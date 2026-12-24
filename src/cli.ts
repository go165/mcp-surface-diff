#!/usr/bin/env node
/**
 * CLI for mcp-surface-diff.
 *
 * Exit codes:
 *   0 = policy passed (no unwaived breaking changes, no blocking unknowns)
 *   1 = breaking changes detected
 *   2 = invalid input, capture error, or blocking unknowns
 */

import fs from "node:fs";
import path from "node:path";
import { captureStdioSurface } from "./capture.js";
import { type SurfaceDiff, diffSurfaces } from "./diff/index.js";
import { type DiffPolicy, applyPolicy, validatePolicy } from "./policy.js";
import { validateSurfaceV1 } from "./surface.js";

function renderMarkdown(diff: SurfaceDiff): string {
  const lines: string[] = [
    "# MCP Surface Diff Report",
    "",
    `- Protocol version: \`${diff.protocolVersionBefore}\` -> \`${diff.protocolVersionAfter}\``,
    `- Complete: \`${String(diff.complete)}\``,
    `- Summary: **${diff.summary.breaking} breaking**, **${diff.summary.unknown} unknown**, **${diff.summary.compatible} compatible**, **${diff.summary.waived} waived**`,
    "",
  ];

  if (diff.changes.length === 0) {
    lines.push("No surface changes detected.");
    return lines.join("\n");
  }

  lines.push("| Level | Rule | Pointer | Details |");
  lines.push("|---|---|---|---|");
  for (const c of diff.changes) {
    const levelLabel = c.waived ? `${c.level} (waived)` : c.level;
    const detail = c.waiverNote ? `${c.message} (${c.waiverNote})` : c.message;
    lines.push(`| ${levelLabel} | \`${c.rule}\` | \`${c.pointer}\` | ${detail.replace(/\|/g, "\\|")} |`);
  }
  return lines.join("\n");
}

function renderText(diff: SurfaceDiff): string {
  const lines = [
    `MCP Surface Diff (${diff.protocolVersionBefore} -> ${diff.protocolVersionAfter}) | ` +
      `breaking=${diff.summary.breaking} unknown=${diff.summary.unknown} ` +
      `compatible=${diff.summary.compatible} waived=${diff.summary.waived} complete=${diff.complete}`,
  ];
  for (const c of diff.changes) {
    const tag = c.waived ? `${c.level.toUpperCase()}:WAIVED` : c.level.toUpperCase();
    lines.push(`  [${tag}] ${c.rule} ${c.pointer}: ${c.message}`);
  }
  return lines.join("\n");
}

function usage(): void {
  console.error(`Usage:
  mcp-surface-diff capture --out <surface.json> [--timeout-ms <ms>] -- <command> [args...]
  mcp-surface-diff compare <old.json> <new.json> [--policy <policy.json>] [--format json|markdown|text] [--out <file>]`);
}

async function runCapture(args: string[]): Promise<number> {
  const sepIdx = args.indexOf("--");
  if (sepIdx === -1 || sepIdx === args.length - 1) {
    console.error("Error: capture requires `-- <command> [args...]`");
    return 2;
  }
  const flagArgs = args.slice(0, sepIdx);
  const cmdArgs = args.slice(sepIdx + 1);
  let outPath: string | undefined;
  let timeoutMs = 5000;

  for (let i = 0; i < flagArgs.length; i++) {
    const flag = flagArgs[i];
    if (flag === "--out" && flagArgs[i + 1]) {
      outPath = flagArgs[++i];
    } else if (flag === "--timeout-ms" && flagArgs[i + 1]) {
      timeoutMs = Number(flagArgs[++i]);
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        console.error("Error: --timeout-ms must be a positive number");
        return 2;
      }
    } else {
      console.error(`Error: unknown capture option "${flag}"`);
      return 2;
    }
  }

  const command = cmdArgs[0]!;
  const restArgs = cmdArgs.slice(1);
  const surface = await captureStdioSurface(command, restArgs, { timeoutMs });
  const json = JSON.stringify(surface, null, 2) + "\n";
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, json, "utf8");
  } else {
    process.stdout.write(json);
  }
  return 0;
}

function runCompare(args: string[]): number {
  const positionals: string[] = [];
  let policyPath: string | undefined;
  let format: "json" | "markdown" | "text" = "text";
  let outPath: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--policy" && args[i + 1]) {
      policyPath = args[++i];
    } else if (arg === "--format" && args[i + 1]) {
      const f = args[++i];
      if (f !== "json" && f !== "markdown" && f !== "text") {
        console.error(`Error: unsupported format "${f}"`);
        return 2;
      }
      format = f;
    } else if ((arg === "--out" || arg === "-o") && args[i + 1]) {
      outPath = args[++i];
    } else if (arg.startsWith("-")) {
      console.error(`Error: unknown compare option "${arg}"`);
      return 2;
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length !== 2) {
    console.error("Error: compare requires <old.json> <new.json>");
    return 2;
  }

  const oldRaw = JSON.parse(fs.readFileSync(positionals[0]!, "utf8")) as unknown;
  const newRaw = JSON.parse(fs.readFileSync(positionals[1]!, "utf8")) as unknown;
  const oldSurface = validateSurfaceV1(oldRaw, positionals[0]!);
  const newSurface = validateSurfaceV1(newRaw, positionals[1]!);

  let policy: DiffPolicy = { failOnUnknown: true };
  if (policyPath) {
    policy = validatePolicy(JSON.parse(fs.readFileSync(policyPath, "utf8")) as unknown);
  }

  const rawDiff = diffSurfaces(oldSurface, newSurface, {
    allowProtocolVersionChange: policy.allowProtocolVersionChange,
  });
  const { diff, exitCode } = applyPolicy(rawDiff, policy);

  const rendered =
    format === "json"
      ? JSON.stringify(diff, null, 2)
      : format === "markdown"
        ? renderMarkdown(diff)
        : renderText(diff);

  if (outPath) {
    fs.writeFileSync(outPath, rendered + "\n", "utf8");
  } else {
    console.log(rendered);
  }
  return exitCode;
}

async function main(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2);
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    usage();
    process.exit(0);
  }

  try {
    if (subcommand === "capture") {
      const code = await runCapture(rest);
      process.exit(code);
    }
    if (subcommand === "compare") {
      const code = runCompare(rest);
      process.exit(code);
    }
    console.error(`Error: unknown subcommand "${subcommand}"`);
    usage();
    process.exit(2);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}

void main();
