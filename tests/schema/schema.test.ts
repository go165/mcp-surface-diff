import { describe, expect, it } from "vitest";
import { applyPolicy, diffSurfaces, type SurfaceV1 } from "../../src/index.js";

function baseSurface(): SurfaceV1 {
  return {
    formatVersion: "v1",
    protocolVersion: "2025-03-26",
    tools: [
      {
        name: "create_issue",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", minLength: 1 },
            severity: { type: "string", enum: ["low", "medium", "high"] },
          },
          required: ["title"],
        },
      },
    ],
    prompts: [{ name: "summarize", arguments: [{ name: "text", required: true }] }],
    resources: [{ uri: "repo://readme", mimeType: "text/markdown" }],
    resourceTemplates: [{ uriTemplate: "repo://issues/{id}", mimeType: "application/json" }],
  };
}

describe("diffSurfaces schema and contract compatibility", () => {
  it("detects enum narrowing and added required input as breaking", () => {
    const oldS = baseSurface();
    const newS = baseSurface();
    newS.tools[0]!.inputSchema = {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1 },
        severity: { type: "string", enum: ["medium", "high"] },
        owner: { type: "string" },
      },
      required: ["title", "owner"],
    };

    const diff = diffSurfaces(oldS, newS);
    const breakingRules = diff.changes.filter((c) => c.level === "breaking").map((c) => c.rule);
    expect(breakingRules).toContain("input-enum-narrowed");
    expect(breakingRules).toContain("input-required-added");
    expect(diff.complete).toBe(true);
  });

  it("reports unknown for $ref, oneOf, and changed outputSchema", () => {
    const oldS = baseSurface();
    const newS = baseSurface();
    newS.tools[0]!.inputSchema = { $ref: "#/$defs/Issue" };
    newS.tools[0]!.outputSchema = { type: "object", properties: { id: { type: "string" } } };

    const diff = diffSurfaces(oldS, newS);
    expect(diff.complete).toBe(false);
    const unknowns = diff.changes.filter((c) => c.level === "unknown").map((c) => c.rule);
    expect(unknowns).toContain("input-schema-unsupported-construct");
    expect(unknowns).toContain("tool-output-schema-changed");
  });

  it("is invariant to property order in JSON schemas", () => {
    const oldS = baseSurface();
    const newS = baseSurface();
    newS.tools[0]!.inputSchema = {
      required: ["title"],
      properties: {
        severity: { enum: ["low", "medium", "high"], type: "string" },
        title: { minLength: 1, type: "string" },
      },
      type: "object",
    };

    const diff = diffSurfaces(oldS, newS);
    expect(diff.changes).toEqual([]);
  });

  it("flags mismatched protocolVersion as breaking unless explicitly allowed", () => {
    const oldS = baseSurface();
    const newS = { ...baseSurface(), protocolVersion: "2025-11-25" };

    const strict = diffSurfaces(oldS, newS);
    expect(strict.changes.some((c) => c.rule === "protocol-version-changed" && c.level === "breaking")).toBe(true);

    const relaxed = diffSurfaces(oldS, newS, { allowProtocolVersionChange: true });
    expect(relaxed.changes.some((c) => c.rule === "protocol-version-changed" && c.level === "compatible")).toBe(true);
  });

  it("detects prompt required argument additions and resource template removals", () => {
    const oldS = baseSurface();
    const newS = baseSurface();
    newS.prompts[0]!.arguments = [
      { name: "text", required: true },
      { name: "lang", required: true },
    ];
    newS.resourceTemplates = [];

    const diff = diffSurfaces(oldS, newS);
    const rules = diff.changes.map((c) => c.rule);
    expect(rules).toContain("prompt-required-argument-added");
    expect(rules).toContain("resource-template-removed");
  });

  it("applies active waivers and flags expired waivers as breaking", () => {
    const oldS = baseSurface();
    const newS = baseSurface();
    newS.tools = [];

    const raw = diffSurfaces(oldS, newS);
    const active = applyPolicy(
      raw,
      {
        waivers: [{ rule: "tool-removed", pointer: "/tools/create_issue", expiresAt: "2030-01-01" }],
      },
      new Date("2026-12-25T00:00:00Z")
    );
    expect(active.exitCode).toBe(0);
    expect(active.diff.summary.waived).toBe(1);

    const expired = applyPolicy(
      raw,
      {
        waivers: [{ rule: "tool-removed", pointer: "/tools/create_issue", expiresAt: "2026-01-01" }],
      },
      new Date("2026-12-25T00:00:00Z")
    );
    expect(expired.exitCode).toBe(1);
    expect(expired.diff.changes.some((c) => c.rule === "waiver-expired")).toBe(true);
  });
});
