# mcp-surface-diff

Compare two Model Context Protocol (MCP) server capability snapshots (`SurfaceV1`) to catch breaking changes across **tools**, **prompts**, **resources**, and **resourceTemplates** before release.

## Why

When an MCP server renames a tool, adds a required parameter, narrows an enum, or drops a resource template, downstream clients often fail silently at runtime. `mcp-surface-diff` gives maintainers an offline, CI-ready compatibility report with JSON Pointers, conservative `unknown` reporting for unsupported JSON Schema constructs, and dated waivers.

## Quickstart

```bash
npm install
npm run build

# Offline diff of two snapshots (exits 1 on breaking changes)
node dist/cli.js compare examples/v1.json examples/v2.json --format markdown

# Capture a live local stdio MCP server snapshot (argv passed directly, never via shell; never calls tools/call)
node dist/cli.js capture --out surface.json -- node examples/server.mjs
```

## Exit Codes

| Code | Meaning |
|---|---|
| `0` | Policy passed (no unwaived breaking changes, no blocking unknowns) |
| `1` | One or more unwaived breaking changes detected |
| `2` | Invalid input, capture error, or blocking `unknown` findings (`failOnUnknown: true`) |

## Supported Compatibility Rules (v1)

| Surface | Breaking | Compatible | Unknown (Conservative) |
|---|---|---|---|
| `protocolVersion` | Mismatched version (unless `allowProtocolVersionChange: true`) | Allowed version change | — |
| `tools` | Tool removed, required input added, property removed, type narrowed, enum narrowed, bounds tightened, `additionalProperties: false` introduced | Tool added, optional input added, required removed, enum widened, bounds relaxed | `$ref`, `oneOf`, `anyOf`, `allOf`, `not`, `patternProperties`, `outputSchema` changed |
| `prompts` | Prompt removed, argument removed, required argument added, optional argument became required | Prompt added, optional argument added, required became optional | — |
| `resources` / `resourceTemplates` | URI or template removed, `mimeType` changed | URI or template added | — |

## Library Usage

```ts
import { diffSurfaces, applyPolicy } from "mcp-surface-diff";

const diff = diffSurfaces(oldSurface, newSurface);
const { diff: finalDiff, exitCode } = applyPolicy(diff, { failOnUnknown: true });
```

## License

MIT
