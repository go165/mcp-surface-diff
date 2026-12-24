import path from "node:path";
import { describe, expect, it } from "vitest";
import { captureStdioSurface } from "../../src/index.js";

const FIXTURE = path.resolve("examples/server.mjs");

describe("captureStdioSurface", () => {
  it("paginates tools/prompts/resources without ever invoking tools/call", async () => {
    const surface = await captureStdioSurface(process.execPath, [FIXTURE], { timeoutMs: 3000 });
    expect(surface.formatVersion).toBe("v1");
    expect(surface.protocolVersion).toBe("2025-03-26");
    expect(surface.tools.map((t) => t.name)).toEqual(["search_docs", "create_ticket"]);
    expect(surface.prompts.map((p) => p.name)).toEqual(["triage_bug"]);
    expect(surface.resources.map((r) => r.uri)).toEqual(["docs://changelog"]);
    expect(surface.resourceTemplates.map((rt) => rt.uriTemplate)).toEqual(["docs://articles/{slug}"]);
  });

  it("aborts cleanly on pagination cursor cycles", async () => {
    await expect(
      captureStdioSurface(process.execPath, [FIXTURE, "--cycle-cursor"], { timeoutMs: 3000 })
    ).rejects.toThrow(/cursor cycle/i);
  });

  it("enforces timeout and reaps hanging child process", async () => {
    await expect(
      captureStdioSurface(process.execPath, [FIXTURE, "--hang"], { timeoutMs: 250 })
    ).rejects.toThrow(/Timeout/);
  });
});
