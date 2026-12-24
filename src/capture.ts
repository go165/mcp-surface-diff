/**
 * Local stdio MCP capability capture.
 *
 * Security & safety invariants:
 *   - Spawns argv directly with `shell: false` (never passes command strings through a shell).
 *   - Never invokes `tools/call`; only calls `initialize` + `*_list` pagination methods.
 *   - Detects pagination cursor cycles and aborts cleanly.
 *   - Enforces timeout and kills/reaps the child process on completion or timeout.
 */

import { spawn } from "node:child_process";
import readline from "node:readline";
import type {
  McpPrompt,
  McpResource,
  McpResourceTemplate,
  McpTool,
  SurfaceV1,
} from "./surface.js";

export interface CaptureOptions {
  timeoutMs?: number;
  maxPages?: number;
  protocolVersion?: string;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export async function captureStdioSurface(
  command: string,
  args: string[],
  options: CaptureOptions = {}
): Promise<SurfaceV1> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxPages = options.maxPages ?? 100;
  const clientProtocolVersion = options.protocolVersion ?? "2025-03-26";

  const child = spawn(command, args, {
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderrBuf = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString("utf8");
  });

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map<
    number,
    { resolve: (res: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  let nextId = 1;

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(trimmed) as JsonRpcResponse;
    } catch {
      return;
    }
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const handler = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) {
        handler.reject(new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`));
      } else {
        handler.resolve(msg.result ?? {});
      }
    }
  });

  let exitErr: Error | null = null;
  const childClosed = new Promise<void>((resolve) => {
    child.once("error", (err) => {
      exitErr = err;
      for (const h of pending.values()) h.reject(err);
      pending.clear();
      resolve();
    });
    child.once("exit", (code, signal) => {
      if (pending.size > 0) {
        const err = new Error(
          `MCP server exited prematurely (code=${String(code)}, signal=${String(signal)}). stderr: ${stderrBuf.trim()}`
        );
        exitErr = err;
        for (const h of pending.values()) h.reject(err);
        pending.clear();
      }
      resolve();
    });
  });

  const sendRequest = (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (exitErr) return Promise.reject(exitErr);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`Timeout after ${timeoutMs}ms waiting for "${method}" response`));
        }
      }, timeoutMs);

      pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
      child.stdin.write(payload + "\n");
    });
  };

  const sendNotification = (method: string, params?: Record<string, unknown>): void => {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, ...(params ? { params } : {}) });
    child.stdin.write(payload + "\n");
  };

  const paginate = async <T>(method: string, field: string): Promise<T[]> => {
    const items: T[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 0; page < maxPages; page++) {
      let res: Record<string, unknown>;
      try {
        res = await sendRequest(method, cursor ? { cursor } : {});
      } catch (err) {
        // Method not found (-32601) is optional per MCP capabilities
        if (err instanceof Error && err.message.includes("-32601")) {
          return [];
        }
        throw err;
      }
      const batch = res[field];
      if (Array.isArray(batch)) {
        items.push(...(batch as T[]));
      }
      const nextCursor = typeof res.nextCursor === "string" && res.nextCursor.length > 0 ? res.nextCursor : undefined;
      if (!nextCursor) {
        return items;
      }
      if (seenCursors.has(nextCursor)) {
        throw new Error(`Pagination cursor cycle detected in ${method}: cursor "${nextCursor}" repeated`);
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    throw new Error(`Exceeded maxPages (${maxPages}) while paginating ${method}`);
  };

  try {
    const init = await sendRequest("initialize", {
      protocolVersion: clientProtocolVersion,
      capabilities: {},
      clientInfo: { name: "mcp-surface-diff", version: "0.1.0" },
    });

    sendNotification("notifications/initialized");

    const protocolVersion =
      typeof init.protocolVersion === "string" ? init.protocolVersion : clientProtocolVersion;
    const serverInfo =
      init.serverInfo && typeof init.serverInfo === "object"
        ? (init.serverInfo as { name?: string; version?: string })
        : undefined;

    const capabilities = (init.capabilities ?? {}) as Record<string, unknown>;

    const tools = capabilities.tools !== undefined ? await paginate<McpTool>("tools/list", "tools") : [];
    const prompts = capabilities.prompts !== undefined ? await paginate<McpPrompt>("prompts/list", "prompts") : [];
    const resources =
      capabilities.resources !== undefined ? await paginate<McpResource>("resources/list", "resources") : [];
    const resourceTemplates =
      capabilities.resources !== undefined
        ? await paginate<McpResourceTemplate>("resources/templates/list", "resourceTemplates")
        : [];

    return {
      formatVersion: "v1",
      protocolVersion,
      ...(serverInfo ? { serverInfo } : {}),
      tools,
      prompts,
      resources,
      resourceTemplates,
    };
  } finally {
    rl.close();
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      const killTimer = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 300);
      await childClosed;
      clearTimeout(killTimer);
    } else {
      await childClosed;
    }
  }
}
