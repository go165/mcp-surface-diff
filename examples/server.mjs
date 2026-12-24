#!/usr/bin/env node
/**
 * Minimal local stdio MCP fixture server with pagination.
 * Explicitly asserts `tools/call` is NEVER invoked during capture.
 * Optional CLI flags: --cycle-cursor (triggers pagination cycle), --hang (never responds).
 */

import readline from "node:readline";

const args = new Set(process.argv.slice(2));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed);
  if (msg.id === undefined) return; // notification

  if (args.has("--hang") && msg.method !== "initialize") {
    return;
  }

  switch (msg.method) {
    case "initialize":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-03-26",
          serverInfo: { name: "example-mcp-fixture", version: "1.0.0" },
          capabilities: { tools: {}, prompts: {}, resources: {} },
        },
      });
      break;

    case "tools/list": {
      const cursor = msg.params?.cursor;
      if (!cursor) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "search_docs",
                description: "Search internal docs",
                inputSchema: {
                  type: "object",
                  properties: { query: { type: "string" } },
                  required: ["query"],
                },
              },
            ],
            nextCursor: "page-2",
          },
        });
      } else if (cursor === "page-2") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              {
                name: "create_ticket",
                description: "Create support ticket",
                inputSchema: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    priority: { type: "string", enum: ["low", "medium", "high"] },
                  },
                  required: ["title"],
                },
              },
            ],
            ...(args.has("--cycle-cursor") ? { nextCursor: "page-2" } : {}),
          },
        });
      }
      break;
    }

    case "prompts/list":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          prompts: [
            {
              name: "triage_bug",
              arguments: [{ name: "issue_id", required: true }],
            },
          ],
        },
      });
      break;

    case "resources/list":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          resources: [{ uri: "docs://changelog", name: "Changelog", mimeType: "text/markdown" }],
        },
      });
      break;

    case "resources/templates/list":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          resourceTemplates: [{ uriTemplate: "docs://articles/{slug}", mimeType: "text/markdown" }],
        },
      });
      break;

    case "tools/call":
      process.stderr.write("FORBIDDEN: tools/call must never be invoked by capture\n");
      process.exit(99);
      break;

    default:
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
  }
});
