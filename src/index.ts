export { captureStdioSurface, type CaptureOptions } from "./capture.js";
export {
  diffSurfaces,
  summarizeDiff,
  type ChangeLevel,
  type DiffOptions,
  type SurfaceChange,
  type SurfaceDiff,
} from "./diff/index.js";
export { diffInputSchema } from "./diff/schema.js";
export { applyPolicy, validatePolicy, type DiffPolicy, type WaiverEntry } from "./policy.js";
export {
  canonicalizeValue,
  escapeJsonPointer,
  stableEqual,
  validateSurfaceV1,
  type JsonSchema,
  type McpPrompt,
  type McpPromptArgument,
  type McpResource,
  type McpResourceTemplate,
  type McpTool,
  type SurfaceV1,
} from "./surface.js";
