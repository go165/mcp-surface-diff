/**
 * Neutral SurfaceV1 snapshot model and validator for MCP servers.
 */

export type JsonSchema = Record<string, unknown>;

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
}

export interface McpPromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface McpPrompt {
  name: string;
  description?: string;
  arguments?: McpPromptArgument[];
}

export interface McpResource {
  uri: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceTemplate {
  uriTemplate: string;
  name?: string;
  description?: string;
  mimeType?: string;
}

export interface SurfaceV1 {
  formatVersion: "v1";
  protocolVersion: string;
  serverInfo?: {
    name?: string;
    version?: string;
  };
  tools: McpTool[];
  prompts: McpPrompt[];
  resources: McpResource[];
  resourceTemplates: McpResourceTemplate[];
}

export function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalizeValue(a)) === JSON.stringify(canonicalizeValue(b));
}

export function validateSurfaceV1(input: unknown, label = "surface"): SurfaceV1 {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`${label}: expected a JSON object`);
  }
  const obj = input as Record<string, unknown>;
  if (obj.formatVersion !== "v1") {
    throw new Error(`${label}: formatVersion must be "v1"`);
  }
  if (typeof obj.protocolVersion !== "string" || obj.protocolVersion.trim().length === 0) {
    throw new Error(`${label}: protocolVersion must be a non-empty string`);
  }

  for (const field of ["tools", "prompts", "resources", "resourceTemplates"] as const) {
    if (!Array.isArray(obj[field])) {
      throw new Error(`${label}: ${field} must be an array`);
    }
  }

  const tools = obj.tools as McpTool[];
  for (const [i, t] of tools.entries()) {
    if (!t || typeof t !== "object" || typeof t.name !== "string" || !t.name) {
      throw new Error(`${label}: tools[${i}].name must be a non-empty string`);
    }
  }

  const prompts = obj.prompts as McpPrompt[];
  for (const [i, p] of prompts.entries()) {
    if (!p || typeof p !== "object" || typeof p.name !== "string" || !p.name) {
      throw new Error(`${label}: prompts[${i}].name must be a non-empty string`);
    }
  }

  const resources = obj.resources as McpResource[];
  for (const [i, r] of resources.entries()) {
    if (!r || typeof r !== "object" || typeof r.uri !== "string" || !r.uri) {
      throw new Error(`${label}: resources[${i}].uri must be a non-empty string`);
    }
  }

  const resourceTemplates = obj.resourceTemplates as McpResourceTemplate[];
  for (const [i, rt] of resourceTemplates.entries()) {
    if (!rt || typeof rt !== "object" || typeof rt.uriTemplate !== "string" || !rt.uriTemplate) {
      throw new Error(`${label}: resourceTemplates[${i}].uriTemplate must be a non-empty string`);
    }
  }

  return obj as unknown as SurfaceV1;
}
