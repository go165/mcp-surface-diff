/**
 * Policy & dated waivers for mcp-surface-diff.
 */

import { type SurfaceChange, type SurfaceDiff, summarizeDiff } from "./diff/index.js";

export interface WaiverEntry {
  rule: string;
  pointer: string;
  expiresAt: string; // ISO-8601 date or timestamp (e.g. "2027-01-01")
  reason?: string;
}

export interface DiffPolicy {
  failOnUnknown?: boolean;
  allowProtocolVersionChange?: boolean;
  waivers?: WaiverEntry[];
}

export function validatePolicy(input: unknown): DiffPolicy {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("policy: expected a JSON object");
  }
  const obj = input as Record<string, unknown>;
  if (obj.waivers !== undefined) {
    if (!Array.isArray(obj.waivers)) {
      throw new Error("policy.waivers must be an array");
    }
    for (const [i, w] of obj.waivers.entries()) {
      if (!w || typeof w !== "object") {
        throw new Error(`policy.waivers[${i}] must be an object`);
      }
      const rec = w as Record<string, unknown>;
      if (typeof rec.rule !== "string" || typeof rec.pointer !== "string" || typeof rec.expiresAt !== "string") {
        throw new Error(`policy.waivers[${i}] requires string rule, pointer, and expiresAt`);
      }
      if (Number.isNaN(Date.parse(rec.expiresAt))) {
        throw new Error(`policy.waivers[${i}].expiresAt is not a valid ISO date: ${rec.expiresAt}`);
      }
    }
  }
  return obj as DiffPolicy;
}

export function applyPolicy(
  diff: SurfaceDiff,
  policy: DiffPolicy,
  now: Date = new Date()
): { diff: SurfaceDiff; exitCode: 0 | 1 | 2 } {
  const waivers = policy.waivers ?? [];
  const nowMs = now.getTime();
  const updated: SurfaceChange[] = [];

  for (const change of diff.changes) {
    if (change.level !== "breaking" && change.level !== "unknown") {
      updated.push(change);
      continue;
    }

    const matching = waivers.find((w) => w.rule === change.rule && w.pointer === change.pointer);
    if (!matching) {
      updated.push(change);
      continue;
    }

    const expMs = Date.parse(matching.expiresAt);
    if (expMs < nowMs) {
      // Waiver expired: keep original breaking/unknown change AND record explicit expiry notice
      updated.push(change);
      updated.push({
        rule: "waiver-expired",
        pointer: change.pointer,
        level: "breaking",
        message: `Waiver for rule "${matching.rule}" expired on ${matching.expiresAt}.`,
        before: matching.expiresAt,
        after: now.toISOString(),
      });
    } else {
      updated.push({
        ...change,
        level: "compatible",
        waived: true,
        waiverNote: `Waived until ${matching.expiresAt}${matching.reason ? `: ${matching.reason}` : ""}`,
      });
    }
  }

  updated.sort((a, b) => {
    const p = a.pointer.localeCompare(b.pointer);
    if (p !== 0) return p;
    return a.rule.localeCompare(b.rule);
  });

  const finalDiff = summarizeDiff(diff.protocolVersionBefore, diff.protocolVersionAfter, updated);
  const failOnUnknown = policy.failOnUnknown ?? true;

  let exitCode: 0 | 1 | 2 = 0;
  if (finalDiff.summary.breaking > 0) {
    exitCode = 1;
  } else if (failOnUnknown && finalDiff.summary.unknown > 0) {
    exitCode = 2;
  }

  return { diff: finalDiff, exitCode };
}
