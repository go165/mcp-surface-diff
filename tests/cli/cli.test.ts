import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLI = path.resolve("dist/cli.js");
const V1 = path.resolve("examples/v1.json");
const V2 = path.resolve("examples/v2.json");
const POLICY = path.resolve("examples/policy.json");

function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
    return { status: 0, stdout, stderr: "" };
  } catch (err: unknown) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

describe("mcp-surface-diff CLI", () => {
  it("exits 1 on examples/v1.json vs examples/v2.json with two breaking JSON Pointers", () => {
    const res = runCli(["compare", V1, V2, "--format", "json"]);
    expect(res.status).toBe(1);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.summary.breaking).toBe(2);
    const pointers = parsed.changes
      .filter((c: { level: string }) => c.level === "breaking")
      .map((c: { pointer: string }) => c.pointer);
    expect(pointers).toContain("/tools/legacy_export");
    expect(pointers).toContain("/tools/create_invoice/inputSchema/required/idempotency_key");
  });

  it("exits 0 when comparing identical snapshots", () => {
    const res = runCli(["compare", V1, V1, "--format", "markdown"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("No surface changes detected.");
  });

  it("applies policy waivers via --policy", () => {
    const res = runCli(["compare", V1, V2, "--policy", POLICY, "--format", "json"]);
    expect(res.status).toBe(1); // one waived, one still breaking
    const parsed = JSON.parse(res.stdout);
    expect(parsed.summary.waived).toBe(1);
    expect(parsed.summary.breaking).toBe(1);
  });

  it("exits 2 on missing input files", () => {
    const res = runCli(["compare", "/nonexistent/a.json", V2]);
    expect(res.status).toBe(2);
  });
});
