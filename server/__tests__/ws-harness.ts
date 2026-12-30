/**
 * ws-harness.ts — drives the real WS plugin over a real socket.
 *
 * The message handler lives inside an Elysia `.ws()` route, so the only way to
 * exercise it as production does — Zod gate, dispatch, event envelopes, buffer
 * writes — is to bind an ephemeral port and speak to it. Everything the plugin
 * collaborates with is injected, so no daemon, session manager or claude is
 * involved; the port is local and released at the end of each test.
 */

import { type AgentProfileSource, emptyAgentProfileSource } from "../agents/profiles";
import type { AuditLog } from "../audit/audit-log";
import type { ServerConfig } from "../config";
import { EventBuffer } from "../event-buffer";
import type { ForegroundTracker } from "../push/foreground";
import type { SessionManager } from "../session-manager";
import { createWsPlugin, type WsBackend } from "../ws";

export const testServerConfig: ServerConfig = {
  port: 0,
  hostname: "127.0.0.1",
  defaultCwd: null,
  allowedRoots: null,
  pushScope: "phone-last" as const,
  basePath: "",
};

const sessionManagerStub = {} as never;

export interface WsHarness {
  /** Messages the server sent, in order, already JSON-parsed. */
  received: Record<string, unknown>[];
  eventBuffer: EventBuffer;
  send(message: unknown): void;
  /** Resolves with the first received message matching `predicate`. */
  waitFor(
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ): Promise<Record<string, unknown>>;
  close(): Promise<void>;
  /** Closes this client's socket and leaves the server running. */
  disconnect(): Promise<void>;
}

/** Collaborator overrides for tests that need a real one instead of the stub. */
export interface WsHarnessOverrides {
  /** A real SessionManager, for the cases that assert on server-held state. */
  sessionManager?: SessionManager;
  auditLog?: AuditLog;
  agentProfiles?: AgentProfileSource;
  /** Bun-only client headers; unsupported runtimes may omit them. */
  headers?: Record<string, string>;
  deviceName?: string;
  foreground?: ForegroundTracker;
}

export async function startWsHarness(
  backend: Partial<WsBackend>,
  serverConfig: ServerConfig = testServerConfig,
  overrides: WsHarnessOverrides = {},
): Promise<WsHarness> {
  const { Elysia } = await import("elysia");
  const eventBuffer = new EventBuffer(500);

  const app = new Elysia()
    .use(
      createWsPlugin(overrides.sessionManager ?? sessionManagerStub, serverConfig, {
        backend: backend as WsBackend,
        eventBuffer,
        clientSink: { current: null },
        auditLog: overrides.auditLog,
        agentProfiles: overrides.agentProfiles ?? emptyAgentProfileSource(),
        foreground: overrides.foreground,
      }),
    )
    // Bound to the address the client dials. A bare `listen(0)` binds the
    // wildcard, and macOS will hand it a port another process already holds on
    // 127.0.0.1; the dial below then reaches that process instead.
    .listen({ port: 0, hostname: "127.0.0.1" });

  const port = (app.server as { port: number }).port;
  const query = overrides.deviceName ? `?device=${encodeURIComponent(overrides.deviceName)}` : "";
  const url = `ws://127.0.0.1:${port}${serverConfig.basePath}/ws${query}`;
  // happy-dom's client accepts browser protocols only, not Bun's header option.
  const socket = new WebSocket(url);
  const received: Record<string, unknown>[] = [];
  const listeners: ((msg: Record<string, unknown>) => void)[] = [];

  socket.onmessage = (event) => {
    const parsed = JSON.parse(String(event.data)) as Record<string, unknown>;
    received.push(parsed);
    for (const listener of [...listeners]) listener(parsed);
  };

  // happy-dom reports a failed handshake with `close` alone, never `error`, so
  // `close` is what turns a refused connection into a failure instead of a hang.
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onclose = (event) => {
      const { code } = event as unknown as { code: number };
      reject(new Error(`ws harness failed to connect to ${url} (close ${code})`));
    };
  });
  socket.onclose = null;

  return {
    received,
    eventBuffer,
    send: (message) => socket.send(JSON.stringify(message)),
    waitFor(predicate, timeoutMs = 2000) {
      const already = received.find(predicate);
      if (already) return Promise.resolve(already);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `timed out waiting; received: ${JSON.stringify(received.map((m) => m.type))}`,
            ),
          );
        }, timeoutMs);
        listeners.push((msg) => {
          if (!predicate(msg)) return;
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    disconnect() {
      if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
      return new Promise<void>((resolve) => {
        socket.onclose = () => resolve();
        socket.close();
      });
    },
    close() {
      socket.close();
      // Force-close: awaiting a graceful stop hangs until the just-closed
      // socket finishes draining, which outlives the test.
      (app.server as { stop(force?: boolean): void } | null)?.stop(true);
      return Promise.resolve();
    },
  };
}
