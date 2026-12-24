/**
 * Core MCP surface diff engine: diffSurfaces(oldSurface, newSurface, options).
 */

import {
  type McpPrompt,
  type McpResource,
  type McpResourceTemplate,
  type McpTool,
  type SurfaceV1,
  escapeJsonPointer,
  stableEqual,
} from "../surface.js";
import { type SurfaceChange, diffInputSchema } from "./schema.js";

export type { ChangeLevel, SurfaceChange } from "./schema.js";

export interface DiffOptions {
  allowProtocolVersionChange?: boolean;
}

export interface SurfaceDiff {
  formatVersion: "v1";
  protocolVersionBefore: string;
  protocolVersionAfter: string;
  complete: boolean;
  summary: {
    breaking: number;
    compatible: number;
    unknown: number;
    waived: number;
  };
  changes: SurfaceChange[];
}

export function diffSurfaces(
  oldSurface: SurfaceV1,
  newSurface: SurfaceV1,
  options: DiffOptions = {}
): SurfaceDiff {
  const changes: SurfaceChange[] = [];

  // 0. Protocol version check: never silently normalize mismatched protocol versions
  if (oldSurface.protocolVersion !== newSurface.protocolVersion) {
    changes.push({
      rule: "protocol-version-changed",
      pointer: "/protocolVersion",
      level: options.allowProtocolVersionChange ? "compatible" : "breaking",
      message: `MCP protocolVersion changed from "${oldSurface.protocolVersion}" to "${newSurface.protocolVersion}".`,
      before: oldSurface.protocolVersion,
      after: newSurface.protocolVersion,
    });
  }

  // 1. Tools
  const oldTools = new Map<string, McpTool>(oldSurface.tools.map((t) => [t.name, t]));
  const newTools = new Map<string, McpTool>(newSurface.tools.map((t) => [t.name, t]));
  const toolNames = [...new Set([...oldTools.keys(), ...newTools.keys()])].sort();

  for (const name of toolNames) {
    const ptr = `/tools/${escapeJsonPointer(name)}`;
    const ot = oldTools.get(name);
    const nt = newTools.get(name);
    if (ot && !nt) {
      changes.push({
        rule: "tool-removed",
        pointer: ptr,
        level: "breaking",
        message: `Tool "${name}" was removed.`,
        before: ot,
        after: undefined,
      });
    } else if (!ot && nt) {
      changes.push({
        rule: "tool-added",
        pointer: ptr,
        level: "compatible",
        message: `Tool "${name}" was added.`,
        before: undefined,
        after: nt,
      });
    } else if (ot && nt) {
      changes.push(...diffInputSchema(ot.inputSchema, nt.inputSchema, `${ptr}/inputSchema`));

      // Output schema changes: conservatively report unknown if outputSchema changed
      if (!stableEqual(ot.outputSchema, nt.outputSchema)) {
        changes.push({
          rule: "tool-output-schema-changed",
          pointer: `${ptr}/outputSchema`,
          level: "unknown",
          message: `Tool "${name}" outputSchema changed; output compatibility is not statically proven in v1.`,
          before: ot.outputSchema,
          after: nt.outputSchema,
        });
      }
    }
  }

  // 2. Prompts
  const oldPrompts = new Map<string, McpPrompt>(oldSurface.prompts.map((p) => [p.name, p]));
  const newPrompts = new Map<string, McpPrompt>(newSurface.prompts.map((p) => [p.name, p]));
  const promptNames = [...new Set([...oldPrompts.keys(), ...newPrompts.keys()])].sort();

  for (const name of promptNames) {
    const ptr = `/prompts/${escapeJsonPointer(name)}`;
    const op = oldPrompts.get(name);
    const np = newPrompts.get(name);
    if (op && !np) {
      changes.push({
        rule: "prompt-removed",
        pointer: ptr,
        level: "breaking",
        message: `Prompt "${name}" was removed.`,
        before: op,
        after: undefined,
      });
    } else if (!op && np) {
      changes.push({
        rule: "prompt-added",
        pointer: ptr,
        level: "compatible",
        message: `Prompt "${name}" was added.`,
        before: undefined,
        after: np,
      });
    } else if (op && np) {
      const oldArgs = new Map((op.arguments ?? []).map((a) => [a.name, a]));
      const newArgs = new Map((np.arguments ?? []).map((a) => [a.name, a]));
      const argNames = [...new Set([...oldArgs.keys(), ...newArgs.keys()])].sort();
      for (const argName of argNames) {
        const argPtr = `${ptr}/arguments/${escapeJsonPointer(argName)}`;
        const oa = oldArgs.get(argName);
        const na = newArgs.get(argName);
        if (oa && !na) {
          changes.push({
            rule: "prompt-argument-removed",
            pointer: argPtr,
            level: "breaking",
            message: `Prompt "${name}" removed argument "${argName}".`,
            before: oa,
            after: undefined,
          });
        } else if (!oa && na) {
          changes.push({
            rule: na.required ? "prompt-required-argument-added" : "prompt-optional-argument-added",
            pointer: argPtr,
            level: na.required ? "breaking" : "compatible",
            message: `Prompt "${name}" added ${na.required ? "required" : "optional"} argument "${argName}".`,
            before: undefined,
            after: na,
          });
        } else if (oa && na) {
          const wasReq = Boolean(oa.required);
          const isReq = Boolean(na.required);
          if (!wasReq && isReq) {
            changes.push({
              rule: "prompt-argument-became-required",
              pointer: `${argPtr}/required`,
              level: "breaking",
              message: `Prompt "${name}" argument "${argName}" became required.`,
              before: false,
              after: true,
            });
          } else if (wasReq && !isReq) {
            changes.push({
              rule: "prompt-argument-became-optional",
              pointer: `${argPtr}/required`,
              level: "compatible",
              message: `Prompt "${name}" argument "${argName}" became optional.`,
              before: true,
              after: false,
            });
          }
        }
      }
    }
  }

  // 3. Resources
  const oldRes = new Map<string, McpResource>(oldSurface.resources.map((r) => [r.uri, r]));
  const newRes = new Map<string, McpResource>(newSurface.resources.map((r) => [r.uri, r]));
  const resUris = [...new Set([...oldRes.keys(), ...newRes.keys()])].sort();

  for (const uri of resUris) {
    const ptr = `/resources/${escapeJsonPointer(uri)}`;
    const or = oldRes.get(uri);
    const nr = newRes.get(uri);
    if (or && !nr) {
      changes.push({
        rule: "resource-removed",
        pointer: ptr,
        level: "breaking",
        message: `Resource "${uri}" was removed.`,
        before: or,
        after: undefined,
      });
    } else if (!or && nr) {
      changes.push({
        rule: "resource-added",
        pointer: ptr,
        level: "compatible",
        message: `Resource "${uri}" was added.`,
        before: undefined,
        after: nr,
      });
    } else if (or && nr && or.mimeType !== nr.mimeType) {
      changes.push({
        rule: "resource-mimetype-changed",
        pointer: `${ptr}/mimeType`,
        level: "breaking",
        message: `Resource "${uri}" mimeType changed from "${String(or.mimeType)}" to "${String(nr.mimeType)}".`,
        before: or.mimeType,
        after: nr.mimeType,
      });
    }
  }

  // 4. Resource Templates
  const oldTpls = new Map<string, McpResourceTemplate>(
    oldSurface.resourceTemplates.map((rt) => [rt.uriTemplate, rt])
  );
  const newTpls = new Map<string, McpResourceTemplate>(
    newSurface.resourceTemplates.map((rt) => [rt.uriTemplate, rt])
  );
  const tplUris = [...new Set([...oldTpls.keys(), ...newTpls.keys()])].sort();

  for (const uriTemplate of tplUris) {
    const ptr = `/resourceTemplates/${escapeJsonPointer(uriTemplate)}`;
    const ort = oldTpls.get(uriTemplate);
    const nrt = newTpls.get(uriTemplate);
    if (ort && !nrt) {
      changes.push({
        rule: "resource-template-removed",
        pointer: ptr,
        level: "breaking",
        message: `Resource template "${uriTemplate}" was removed.`,
        before: ort,
        after: undefined,
      });
    } else if (!ort && nrt) {
      changes.push({
        rule: "resource-template-added",
        pointer: ptr,
        level: "compatible",
        message: `Resource template "${uriTemplate}" was added.`,
        before: undefined,
        after: nrt,
      });
    } else if (ort && nrt && ort.mimeType !== nrt.mimeType) {
      changes.push({
        rule: "resource-template-mimetype-changed",
        pointer: `${ptr}/mimeType`,
        level: "breaking",
        message: `Resource template "${uriTemplate}" mimeType changed from "${String(ort.mimeType)}" to "${String(nrt.mimeType)}".`,
        before: ort.mimeType,
        after: nrt.mimeType,
      });
    }
  }

  // Canonical sort so property/item order in inputs never affects output
  changes.sort((a, b) => {
    const p = a.pointer.localeCompare(b.pointer);
    if (p !== 0) return p;
    return a.rule.localeCompare(b.rule);
  });

  return summarizeDiff(oldSurface.protocolVersion, newSurface.protocolVersion, changes);
}

export function summarizeDiff(
  protocolVersionBefore: string,
  protocolVersionAfter: string,
  changes: SurfaceChange[]
): SurfaceDiff {
  let breaking = 0;
  let compatible = 0;
  let unknown = 0;
  let waived = 0;
  for (const c of changes) {
    if (c.waived) waived += 1;
    if (c.level === "breaking") breaking += 1;
    else if (c.level === "compatible") compatible += 1;
    else unknown += 1;
  }
  return {
    formatVersion: "v1",
    protocolVersionBefore,
    protocolVersionAfter,
    complete: unknown === 0,
    summary: { breaking, compatible, unknown, waived },
    changes,
  };
}
