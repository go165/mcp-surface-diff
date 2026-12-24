/**
 * Conservative JSON Schema compatibility diff for MCP tool inputSchema.
 *
 * Explicitly supported rules:
 *   - type changes / narrowing
 *   - required property additions / removals
 *   - property additions / removals / recursive property diffs
 *   - enum narrowing / widening
 *   - numeric & string bound tightening / loosening (minimum, maximum, minLength, maxLength)
 *   - additionalProperties tightening (true/omitted -> false)
 *
 * Unsupported constructs ($ref, oneOf, anyOf, allOf, not, patternProperties, if/then/else)
 * conservatively emit `unknown` rather than guessing compatibility.
 */

import { type JsonSchema, escapeJsonPointer, stableEqual } from "../surface.js";

export type ChangeLevel = "breaking" | "compatible" | "unknown";

export interface SurfaceChange {
  rule: string;
  pointer: string;
  level: ChangeLevel;
  message: string;
  before?: unknown;
  after?: unknown;
  waived?: boolean;
  waiverNote?: string;
}

const UNSUPPORTED_KEYWORDS = [
  "$ref",
  "oneOf",
  "anyOf",
  "allOf",
  "not",
  "patternProperties",
  "if",
  "then",
  "else",
  "dependentRequired",
  "dependentSchemas",
] as const;

function hasUnsupportedKeyword(schema: JsonSchema): string | undefined {
  for (const kw of UNSUPPORTED_KEYWORDS) {
    if (kw in schema && schema[kw] !== undefined) {
      return kw;
    }
  }
  return undefined;
}

function normalizeTypes(schema: JsonSchema): Set<string> | null {
  const t = schema.type;
  if (typeof t === "string") return new Set([t]);
  if (Array.isArray(t) && t.every((x) => typeof x === "string")) return new Set(t as string[]);
  return null;
}

export function diffInputSchema(
  before: JsonSchema | undefined,
  after: JsonSchema | undefined,
  basePointer: string,
  depth = 0
): SurfaceChange[] {
  const changes: SurfaceChange[] = [];

  if (depth > 32) {
    changes.push({
      rule: "schema-depth-limit",
      pointer: basePointer,
      level: "unknown",
      message: "Exceeded maximum schema nesting depth (32); compatibility cannot be proven.",
    });
    return changes;
  }

  if (stableEqual(before ?? {}, after ?? {})) {
    return changes;
  }

  const oldS: JsonSchema = before ?? {};
  const newS: JsonSchema = after ?? {};

  const oldUnsupported = hasUnsupportedKeyword(oldS);
  const newUnsupported = hasUnsupportedKeyword(newS);
  if (oldUnsupported || newUnsupported) {
    const kw = newUnsupported ?? oldUnsupported;
    changes.push({
      rule: "input-schema-unsupported-construct",
      pointer: `${basePointer}/${escapeJsonPointer(String(kw))}`,
      level: "unknown",
      message: `Schema uses unsupported keyword "${kw}"; cannot statically prove compatibility.`,
      before: oldS[String(kw)],
      after: newS[String(kw)],
    });
    return changes;
  }

  // 1. Type compatibility
  const oldTypes = normalizeTypes(oldS);
  const newTypes = normalizeTypes(newS);
  if (oldTypes && newTypes) {
    const removedTypes = [...oldTypes].filter((t) => !newTypes.has(t)).sort();
    const addedTypes = [...newTypes].filter((t) => !oldTypes.has(t)).sort();
    if (removedTypes.length > 0) {
      changes.push({
        rule: "input-type-narrowed",
        pointer: `${basePointer}/type`,
        level: "breaking",
        message: `Input type removed accepted type(s): ${removedTypes.join(", ")}.`,
        before: oldS.type,
        after: newS.type,
      });
    } else if (addedTypes.length > 0) {
      changes.push({
        rule: "input-type-widened",
        pointer: `${basePointer}/type`,
        level: "compatible",
        message: `Input type added accepted type(s): ${addedTypes.join(", ")}.`,
        before: oldS.type,
        after: newS.type,
      });
    }
  } else if (!oldTypes && newTypes) {
    changes.push({
      rule: "input-type-added",
      pointer: `${basePointer}/type`,
      level: "breaking",
      message: `Input schema introduced type constraint "${String(newS.type)}".`,
      before: undefined,
      after: newS.type,
    });
  } else if (oldTypes && !newTypes) {
    changes.push({
      rule: "input-type-relaxed",
      pointer: `${basePointer}/type`,
      level: "compatible",
      message: `Input schema removed type constraint "${String(oldS.type)}".`,
      before: oldS.type,
      after: undefined,
    });
  }

  // 2. Enum narrowing / widening
  if (Array.isArray(oldS.enum) || Array.isArray(newS.enum)) {
    if (Array.isArray(oldS.enum) && Array.isArray(newS.enum)) {
      const oldEnum: unknown[] = oldS.enum;
      const newEnum: unknown[] = newS.enum;
      const removedVals = oldEnum.filter((v) => !newEnum.some((nv) => stableEqual(v, nv)));
      const addedVals = newEnum.filter((v) => !oldEnum.some((ov) => stableEqual(v, ov)));
      if (removedVals.length > 0) {
        changes.push({
          rule: "input-enum-narrowed",
          pointer: `${basePointer}/enum`,
          level: "breaking",
          message: `Input enum removed value(s): ${JSON.stringify(removedVals)}.`,
          before: oldS.enum,
          after: newS.enum,
        });
      }
      if (addedVals.length > 0) {
        changes.push({
          rule: "input-enum-widened",
          pointer: `${basePointer}/enum`,
          level: "compatible",
          message: `Input enum added value(s): ${JSON.stringify(addedVals)}.`,
          before: oldS.enum,
          after: newS.enum,
        });
      }
    } else if (!Array.isArray(oldS.enum) && Array.isArray(newS.enum)) {
      changes.push({
        rule: "input-enum-introduced",
        pointer: `${basePointer}/enum`,
        level: "breaking",
        message: "Input schema added an enum restriction where previously unrestricted.",
        before: undefined,
        after: newS.enum,
      });
    } else {
      changes.push({
        rule: "input-enum-removed",
        pointer: `${basePointer}/enum`,
        level: "compatible",
        message: "Input schema removed enum restriction.",
        before: oldS.enum,
        after: undefined,
      });
    }
  }

  // 3. Required properties
  const oldReq = new Set(Array.isArray(oldS.required) ? (oldS.required as string[]) : []);
  const newReq = new Set(Array.isArray(newS.required) ? (newS.required as string[]) : []);
  for (const prop of [...newReq].sort()) {
    if (!oldReq.has(prop)) {
      changes.push({
        rule: "input-required-added",
        pointer: `${basePointer}/required/${escapeJsonPointer(prop)}`,
        level: "breaking",
        message: `Input property "${prop}" became required.`,
        before: false,
        after: true,
      });
    }
  }
  for (const prop of [...oldReq].sort()) {
    if (!newReq.has(prop)) {
      changes.push({
        rule: "input-required-removed",
        pointer: `${basePointer}/required/${escapeJsonPointer(prop)}`,
        level: "compatible",
        message: `Input property "${prop}" is no longer required.`,
        before: true,
        after: false,
      });
    }
  }

  // 4. additionalProperties tightening
  if (oldS.additionalProperties !== false && newS.additionalProperties === false) {
    changes.push({
      rule: "input-additional-properties-forbidden",
      pointer: `${basePointer}/additionalProperties`,
      level: "breaking",
      message: "Input schema now forbids additionalProperties.",
      before: oldS.additionalProperties ?? true,
      after: false,
    });
  } else if (oldS.additionalProperties === false && newS.additionalProperties !== false) {
    changes.push({
      rule: "input-additional-properties-relaxed",
      pointer: `${basePointer}/additionalProperties`,
      level: "compatible",
      message: "Input schema now permits additionalProperties.",
      before: false,
      after: newS.additionalProperties ?? true,
    });
  }

  // 5. Numeric and string bounds
  const lowerBounds = ["minimum", "minLength", "minItems"] as const;
  for (const kw of lowerBounds) {
    const ov = typeof oldS[kw] === "number" ? (oldS[kw] as number) : undefined;
    const nv = typeof newS[kw] === "number" ? (newS[kw] as number) : undefined;
    if (nv !== undefined && (ov === undefined || nv > ov)) {
      changes.push({
        rule: `input-${kw}-tightened`,
        pointer: `${basePointer}/${kw}`,
        level: "breaking",
        message: `Input constraint "${kw}" tightened from ${String(ov ?? "none")} to ${nv}.`,
        before: ov,
        after: nv,
      });
    } else if (ov !== undefined && (nv === undefined || nv < ov)) {
      changes.push({
        rule: `input-${kw}-relaxed`,
        pointer: `${basePointer}/${kw}`,
        level: "compatible",
        message: `Input constraint "${kw}" relaxed from ${ov} to ${String(nv ?? "none")}.`,
        before: ov,
        after: nv,
      });
    }
  }

  const upperBounds = ["maximum", "maxLength", "maxItems"] as const;
  for (const kw of upperBounds) {
    const ov = typeof oldS[kw] === "number" ? (oldS[kw] as number) : undefined;
    const nv = typeof newS[kw] === "number" ? (newS[kw] as number) : undefined;
    if (nv !== undefined && (ov === undefined || nv < ov)) {
      changes.push({
        rule: `input-${kw}-tightened`,
        pointer: `${basePointer}/${kw}`,
        level: "breaking",
        message: `Input constraint "${kw}" tightened from ${String(ov ?? "none")} to ${nv}.`,
        before: ov,
        after: nv,
      });
    } else if (ov !== undefined && (nv === undefined || nv > ov)) {
      changes.push({
        rule: `input-${kw}-relaxed`,
        pointer: `${basePointer}/${kw}`,
        level: "compatible",
        message: `Input constraint "${kw}" relaxed from ${ov} to ${String(nv ?? "none")}.`,
        before: ov,
        after: nv,
      });
    }
  }

  // 6. Object properties
  const oldProps =
    oldS.properties && typeof oldS.properties === "object" && !Array.isArray(oldS.properties)
      ? (oldS.properties as Record<string, JsonSchema>)
      : {};
  const newProps =
    newS.properties && typeof newS.properties === "object" && !Array.isArray(newS.properties)
      ? (newS.properties as Record<string, JsonSchema>)
      : {};
  const propKeys = [...new Set([...Object.keys(oldProps), ...Object.keys(newProps)])].sort();

  for (const key of propKeys) {
    const propPtr = `${basePointer}/properties/${escapeJsonPointer(key)}`;
    const op = oldProps[key];
    const np = newProps[key];
    if (op && !np) {
      changes.push({
        rule: "input-property-removed",
        pointer: propPtr,
        level: newS.additionalProperties === false ? "breaking" : "breaking",
        message: `Input property "${key}" was removed.`,
        before: op,
        after: undefined,
      });
    } else if (!op && np) {
      // If it's also required, input-required-added already emits a breaking change.
      changes.push({
        rule: "input-property-added",
        pointer: propPtr,
        level: "compatible",
        message: `Input property "${key}" was added.`,
        before: undefined,
        after: np,
      });
    } else if (op && np) {
      changes.push(...diffInputSchema(op, np, propPtr, depth + 1));
    }
  }

  // 7. Array items
  if (
    oldS.items &&
    newS.items &&
    typeof oldS.items === "object" &&
    typeof newS.items === "object" &&
    !Array.isArray(oldS.items) &&
    !Array.isArray(newS.items)
  ) {
    changes.push(
      ...diffInputSchema(
        oldS.items as JsonSchema,
        newS.items as JsonSchema,
        `${basePointer}/items`,
        depth + 1
      )
    );
  }

  return changes;
}
