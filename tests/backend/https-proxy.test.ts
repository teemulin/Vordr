import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection, type Socket } from "node:net";
import { Writable } from "node:stream";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createAdministrator, initializeAdministratorTable } from "../../src/auth/administrator.js";
import { parseAccessConfig } from "../../src/config/access.js";
import { openDatabase } from "../../src/database/index.js";
import { buildServer } from "../../src/server/app.js";
import { createTestCertificates, createTestProxy, testHostname } from "./fixtures/https-proxy.js";

const logRecords = vi.hoisted(() => [] as string[]);
vi.mock("../../src/server/logger.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/server/logger.js")>();
  return {
    loggerOptions: {
      ...original.loggerOptions,
      logger: {
        ...original.loggerOptions.logger,
        stream: new Writable({
          write(chunk: Buffer, _encoding, callback) {
            logRecords.push(chunk.toString());
            callback();
          },
        }),
      },
    },
  };
});

describe("real HTTPS reverse proxy and WSS", () => {
  let certificates: ReturnType<typeof createTestCertificates>;
  let proxy: Awaited<ReturnType<typeof createTestProxy>>;
  let app: ReturnType<typeof buildServer>;
  let directory: string;
  let password: string;
  const clients = new Set<WebSocket>();

  beforeAll(() => {
    certificates = createTestCertificates();
  }, 15000);

  beforeEach(async () => {
    logRecords.length = 0;
    directory = mkdtempSync(join(tmpdir(), "vordr-proxy-db-"));
    const databasePath = join(directory, "test.db");
    const database = openDatabase(databasePath);
    password = randomUUID();
    try {
      initializeAdministratorTable(database);
      await createAdministrator(database, password);
    } finally {
      database.close();
    }
    proxy = await createTestProxy(certificates);
    app = buildServer(databasePath, parseAccessConfig({
      VORDR_ACCESS_MODE: "https-proxy", VORDR_PUBLIC_ORIGIN: proxy.origin,
    }));
    const address = new URL(await app.listen({ host: "127.0.0.1", port: 0 }));
    proxy.setUpstreamPort(Number(address.port));
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const client of clients) client.terminate();
    clients.clear();
    try {
      await proxy?.close();
      await app?.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function request(
    method: string, path: string, headers: OutgoingHttpHeaders = {}, payload?: unknown, ca: Buffer = certificates.ca,
  ): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      const client = httpsRequest({
        hostname: "127.0.0.1", servername: testHostname, port: proxy.port, path, method, ca,
        rejectUnauthorized: true, agent: false,
        headers: {
          host: new URL(proxy.origin).host, ...headers,
          ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }),
        },
      }, (response) => {
        let contents = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => { contents += chunk; });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: contents }));
        response.on("error", reject);
      });
      client.on("error", reject);
      client.setTimeout(3000, () => client.destroy(new Error("HTTPS test request timed out")));
      client.end(body);
    });
  }

  async function login(): Promise<string> {
    const response = await request("POST", "/api/auth/login", { origin: proxy.origin }, { password });
    expect(response.status).toBe(204);
    expect(response.headers["cache-control"]).toContain("no-store");
    const cookie = response.headers["set-cookie"]?.[0];
    if (!cookie) throw new Error("Missing secure session cookie");
    expect(cookie).toMatch(/^__Host-vordr=.*; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    expect(cookie).not.toContain("Domain=");
    return cookie.split(";")[0] ?? "";
  }

  function expectRemoteSecurityHeaders(headers: IncomingHttpHeaders): void {
    const policy = String(headers["content-security-policy"]).split(";");
    expect(policy).toContain(`connect-src 'self' ${proxy.origin.replace("https:", "wss:")}`);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(headers["strict-transport-security"]).toBe("max-age=31536000");
    expect(headers["permissions-policy"]).toBe("camera=(self), microphone=()");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("no-referrer");
  }

  function upgrade(headers: OutgoingHttpHeaders, autoPong = true): Promise<WebSocket | number> {
    return new Promise((resolve, reject) => {
      const client = new WebSocket(proxy.origin.replace("https:", "wss:") + "/ws", {
        ca: certificates.ca, rejectUnauthorized: true, family: 4, handshakeTimeout: 3000, autoPong,
        lookup: (_hostname, _options, callback) => callback(null, "127.0.0.1", 4),
        headers,
      });
      clients.add(client);
      client.on("error", reject);
      client.once("open", () => resolve(client));
      client.once("unexpected-response", (_request, response) => {
        response.resume();
        try {
          expectRemoteSecurityHeaders(response.headers);
          resolve(response.statusCode ?? 0);
        } catch (error) {
          reject(error);
        } finally {
          client.terminate();
        }
      });
    });
  }

  async function openSocket(cookie: string, autoPong = true): Promise<WebSocket> {
    const result = await upgrade({ origin: proxy.origin, cookie }, autoPong);
    if (typeof result === "number") throw new Error(`Unexpected upgrade status ${result}`);
    return result;
  }

  it("verifies TLS and the canonical HTTPS origin on the real HTTP proxy path", async () => {
    expect((await request("GET", "/health")).status).toBe(200);
    await expect(request("GET", "/health", {}, undefined, Buffer.from(""))).rejects.toThrow();
    const response = await request("GET", "/api/auth/session", {
      "x-forwarded-host": "foreign.example.test",
      "x-forwarded-proto": "http",
      "x-forwarded-for": "bad",
      "tailscale-user-login": "synthetic@example.test",
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ authenticated: false });
    expect(response.headers["strict-transport-security"]).toBe("max-age=31536000");
    expect(String(response.headers["content-security-policy"]).split(";"))
      .toContain(`connect-src 'self' ${proxy.origin.replace("https:", "wss:")}`);
    expect(response.headers["permissions-policy"]).toBe("camera=(self), microphone=()");
    expect((await request("GET", "/health", { host: "foreign.example.test" })).status).toBe(403);
    expect((await request("POST", "/api/auth/login", { origin: "https://foreign.example.test" }, { password })).status)
      .toBe(403);
  });

  it("keeps all security headers on rejected HTTPS responses", async () => {
    const foreignLogin = await request("POST", "/api/auth/login", {
      origin: "https://foreign.example.test",
    }, { password });
    const mismatchedHost = await request("GET", "/health", { host: "foreign.example.test" });
    const deniedUnknownRoute = await request("GET", "/does-not-exist", { host: "foreign.example.test" });
    for (const response of [foreignLogin, mismatchedHost, deniedUnknownRoute]) {
      expect(response.status).toBe(403);
      expect(response.headers["cache-control"]).toContain("no-store");
      expectRemoteSecurityHeaders(response.headers);
    }
    const missingRoute = await request("GET", "/does-not-exist");
    expect(missingRoute.status).toBe(404);
    expectRemoteSecurityHeaders(missingRoute.headers);
  });

  it("rejects duplicated raw headers over an actual backend TCP connection", async () => {
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("Missing backend address");
    expect(address.address).toBe("127.0.0.1");
    const authority = new URL(proxy.origin).host;
    const entries = [
      ["Host", authority], ["X-Forwarded-Host", authority], ["X-Forwarded-Proto", "https"],
      ["X-Forwarded-For", "192.0.2.10"], ["Origin", proxy.origin],
    ] as const;
    for (const [duplicate, value] of entries) {
      const status = await new Promise<number>((resolve, reject) => {
        const socket = createConnection({ host: "127.0.0.1", port: address.port });
        socket.setEncoding("utf8");
        socket.setTimeout(3000, () => socket.destroy(new Error("Raw header test timed out")));
        socket.on("error", reject);
        socket.once("connect", () => {
          const headers = [...entries, [duplicate, value], ["Connection", "close"]];
          socket.write("GET /health HTTP/1.1\r\n" +
            headers.map(([name, content]) => `${name}: ${content}\r\n`).join("") + "\r\n");
        });
        let response = "";
        socket.on("data", (chunk: string) => {
          response += chunk;
          if (!response.includes("\r\n")) return;
          const match = /^HTTP\/1\.1 (\d{3})/.exec(response);
          socket.destroy();
          if (!match) reject(new Error("Missing HTTP response"));
          else resolve(Number(match[1]));
        });
      });
      // A duplicate Host may be rejected by the HTTP parser itself.
      expect([400, 403]).toContain(status);
    }
  });

  it("closes a rejected raw upgrade from the backend without client-side teardown", async () => {
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("Missing backend address");
    const authority = new URL(proxy.origin).host;
    let backendSocket: Socket | undefined;
    const captureBackendSocket = (connection: Socket): void => { backendSocket = connection; };
    app.server.once("connection", captureBackendSocket);
    // Keep the writable half open so the client cannot initiate the
    // disconnect, even after it receives the server's TCP FIN.
    const socket = createConnection({ host: "127.0.0.1", port: address.port, allowHalfOpen: true });
    try {
      const response = await new Promise<string>((resolve, reject) => {
        let contents = "";
        socket.setEncoding("utf8");
        socket.setTimeout(2000, () => reject(new Error("Backend did not close the rejected upgrade")));
        socket.on("error", reject);
        socket.once("close", () => reject(new Error("Connection closed without receiving backend FIN")));
        socket.on("data", (chunk: string) => { contents += chunk; });
        socket.once("end", () => resolve(contents));
        socket.once("connect", () => {
          socket.write([
            "GET /ws HTTP/1.1",
            `Host: ${authority}`,
            `X-Forwarded-Host: ${authority}`,
            "X-Forwarded-Proto: https",
            "X-Forwarded-For: 192.0.2.10",
            "Origin: https://foreign.example.test",
            "Connection: Upgrade",
            "Upgrade: websocket",
            "Sec-WebSocket-Version: 13",
            `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
            "",
            "",
          ].join("\r\n"));
        });
      });
      expect(response).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/);
      expect(response).toContain('{"error":"Forbidden"}');
      // Receiving FIN alone is not enough: prove the backend no longer
      // owns the connection while this client has not ended its write side.
      await vi.waitFor(async () => {
        const connections = await new Promise<number>((resolve, reject) =>
          app.server.getConnections((error, count) => error ? reject(error) : resolve(count)));
        expect(connections).toBe(0);
      });
    } finally {
      // Cleanup only after the FIN/connection-count assertions (or failure),
      // so a regression cannot leave the test server waiting indefinitely.
      socket.destroy();
      backendSocket?.destroy();
      app.server.removeListener("connection", captureBackendSocket);
    }
  });

  it("allows only authenticated same-origin WSS peers and closes a revoked session", async () => {
    const cookie = await login();
    const viewerCookie = await login();
    expect((await request("GET", "/api/auth/session", { cookie })).body).toBe('{"authenticated":true}');
    expect(await upgrade({ origin: proxy.origin })).toBe(401);
    expect(await upgrade({ cookie })).toBe(403);
    expect(await upgrade({ cookie, origin: "null" })).toBe(403);
    expect(await upgrade({ cookie, origin: "https://foreign.example.test" })).toBe(403);
    expect(await upgrade({ cookie, origin: `${proxy.origin}, ${proxy.origin}` })).toBe(403);
    const sender = await openSocket(cookie);
    const viewer = await openSocket(viewerCookie);
    expect(await upgrade({ origin: proxy.origin, cookie })).toBe(503);

    const message = once(viewer, "message");
    viewer.send(JSON.stringify({ type: "hello" }));
    const [data] = await message;
    expect(JSON.parse(data.toString())).toMatchObject({ type: "hello", peerCount: 2 });

    const senderClosed = once(sender, "close");
    const peerLeft = once(viewer, "message");
    const logout = await request("POST", "/api/auth/logout", { origin: proxy.origin, cookie });
    expect(logout.status).toBe(204);
    expect(logout.headers["set-cookie"]?.[0]).toMatch(/__Host-vordr=.*(?:Expires=Thu, 01 Jan 1970|Max-Age=0)/i);
    expect((await senderClosed)[0]).toBe(1008);
    expect(JSON.parse((await peerLeft)[0].toString())).toEqual({ type: "peer-left" });
    expect((await request("GET", "/api/auth/session", { cookie })).body).toBe('{"authenticated":false}');
    expect(await upgrade({ origin: proxy.origin, cookie })).toBe(401);
    expect((await request("GET", "/api/auth/session", { cookie: viewerCookie })).body)
      .toBe('{"authenticated":true}');
    const viewerClosed = once(viewer, "close");
    viewer.close();
    await viewerClosed;
    await vi.waitFor(async () => {
      const count = await new Promise<number>((resolve, reject) =>
        app.server.getConnections((error, connections) => error ? reject(error) : resolve(connections)));
      expect(count).toBe(0);
    });
  }, 15000);

  it("expires an unresponsive signaling socket and frees its slot without revoking its session", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const initialIntervals = vi.getTimerCount();
    const staleCookie = await login();
    const stale = await openSocket(staleCookie, false);
    const healthy = await openSocket(await login());
    expect(await upgrade({ origin: proxy.origin, cookie: staleCookie })).toBe(503);
    expect(vi.getTimerCount()).toBe(initialIntervals + 2);

    const stalePings: Buffer[] = [];
    const healthyPings: Buffer[] = [];
    stale.on("ping", (data) => stalePings.push(data));
    healthy.on("ping", (data) => healthyPings.push(data));
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => {
      expect(stalePings).toHaveLength(1);
      expect(healthyPings).toHaveLength(1);
    }, { timeout: 1000 });
    // A JSON roundtrip fences the healthy client's automatic protocol pong.
    const pong = once(healthy, "message");
    healthy.send(JSON.stringify({ type: "ping" }));
    expect(JSON.parse((await pong)[0].toString())).toEqual({ type: "pong" });
    // An unsolicited protocol pong must not acknowledge the pending ping.
    stale.pong(Buffer.from("unsolicited"));
    const staleRoundtrip = once(stale, "message");
    stale.send(JSON.stringify({ type: "ping" }));
    expect(JSON.parse((await staleRoundtrip)[0].toString())).toEqual({ type: "pong" });
    const closed = once(stale, "close");
    const peerLeft = once(healthy, "message");
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(stale.readyState).toBe(WebSocket.CLOSED), { timeout: 1000 });
    expect((await closed)[0]).toBe(1006);
    expect(JSON.parse((await peerLeft)[0].toString())).toEqual({ type: "peer-left" });
    expect(healthy.readyState).toBe(WebSocket.OPEN);
    await vi.waitFor(() => expect(healthyPings).toHaveLength(2), { timeout: 1000 });
    expect(healthyPings[1]).not.toEqual(healthyPings[0]);
    // Only the healthy socket's heartbeat should remain scheduled.
    expect(vi.getTimerCount()).toBe(initialIntervals + 1);
    expect((await request("GET", "/api/auth/session", { cookie: staleCookie })).body).toBe('{"authenticated":true}');
    const replacement = await openSocket(staleCookie);
    const hello = once(replacement, "message");
    replacement.send(JSON.stringify({ type: "hello" }));
    expect(JSON.parse((await hello)[0].toString())).toMatchObject({ type: "hello", peerCount: 2 });
    expect(await upgrade({ origin: proxy.origin, cookie: staleCookie })).toBe(503);
    expect(vi.getTimerCount()).toBe(initialIntervals + 2);
    const replacementClosed = once(replacement, "close");
    const replacementLeft = once(healthy, "message");
    replacement.close();
    expect((await replacementClosed)[0]).toBe(1005);
    expect(JSON.parse((await replacementLeft)[0].toString())).toEqual({ type: "peer-left" });
    expect(vi.getTimerCount()).toBe(initialIntervals + 1);
  }, 15000);

  it("notifies a waiting peer when a new peer first says hello, but not on subsequent requests", async () => {
    const sender = await openSocket(await login());
    const senderHello = once(sender, "message");
    sender.send(JSON.stringify({ type: "hello" }));
    expect(JSON.parse((await senderHello)[0].toString())).toMatchObject({ type: "hello", peerCount: 1 });

    const viewer = await openSocket(await login());
    const senderMessages: unknown[] = [];
    sender.on("message", (data) => senderMessages.push(JSON.parse(data.toString())));
    const viewerHello = once(viewer, "message");
    viewer.send(JSON.stringify({ type: "hello" }));
    expect(JSON.parse((await viewerHello)[0].toString())).toMatchObject({ type: "hello", peerCount: 2 });
    // The pong fences all earlier server messages to this socket.
    sender.send(JSON.stringify({ type: "ping" }));
    await vi.waitFor(() => expect(senderMessages.at(-1)).toEqual({ type: "pong" }));
    expect(senderMessages).toEqual([
      expect.objectContaining({ type: "hello", peerCount: 2 }),
      { type: "pong" },
    ]);

    senderMessages.length = 0;
    const viewerNext = once(viewer, "message");
    viewer.send(JSON.stringify({ type: "hello" }));
    expect(JSON.parse((await viewerNext)[0].toString())).toMatchObject({ type: "hello", peerCount: 2 });
    sender.send(JSON.stringify({ type: "ping" }));
    await vi.waitFor(() => expect(senderMessages.at(-1)).toEqual({ type: "pong" }));
    expect(senderMessages).toEqual([{ type: "pong" }]);
  });

  it("revokes an expired session and closes its real signaling socket", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cookie = await login();
    const client = await openSocket(cookie);
    const closed = once(client, "close");
    await vi.advanceTimersByTimeAsync(8 * 60 * 60 * 1000);
    vi.useRealTimers();
    expect((await closed)[0]).toBe(1008);
    expect((await request("GET", "/api/auth/session", { cookie })).body).toBe('{"authenticated":false}');
    expect(await upgrade({ origin: proxy.origin, cookie })).toBe(401);
  }, 15000);

  it("does not log auth secrets, forwarding metadata or malformed signaling contents", async () => {
    const cookie = await login();
    const client = await openSocket(cookie);
    const marker = `private-signaling-${randomUUID()}`;
    const closed = once(client, "close");
    client.send(`{"private": "${marker}"`);
    expect((await closed)[0]).toBe(1007);
    await request("GET", "/health", {
      host: "wrong.example.test", "x-forwarded-for": "192.0.2.99", "tailscale-user-login": "private@example.test",
    });
    expect(logRecords.join("")).toContain("signaling.invalid_payload");
    for (const value of [password, cookie, marker, "192.0.2.99", "private@example.test", "wrong.example.test"]) {
      expect(logRecords.join("")).not.toContain(value);
    }
  }, 15000);
});
