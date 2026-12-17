import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdministrator, getAdministratorHash, initializeAdministratorTable } from "../../src/auth/administrator.js";
import { openDatabase } from "../../src/database/index.js";
import { buildServer } from "../../src/server/app.js";

const logRecords = vi.hoisted(() => [] as string[]);
const verification = vi.hoisted(() => ({
  wait: undefined as Promise<void> | undefined,
  started: undefined as (() => void) | undefined,
}));

vi.mock("@node-rs/argon2", async (importOriginal) => {
  const original = await importOriginal<typeof import("@node-rs/argon2")>();
  return {
    ...original,
    verify: async (...args: Parameters<typeof original.verify>) => {
      if (verification.wait) {
        verification.started?.();
        await verification.wait;
      }
      return original.verify(...args);
    },
  };
});

vi.mock("../../src/server/logger.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/server/logger.js")>();
  return {
    loggerOptions: {
      ...original.loggerOptions,
      logger: {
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

const headers = { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" };

describe("administrator authentication", () => {
  let app: ReturnType<typeof buildServer>;
  let directory: string;
  let password: string;

  beforeEach(async () => {
    logRecords.length = 0;
    directory = mkdtempSync(join(tmpdir(), "vordr-auth-test-"));
    const databasePath = join(directory, "test.db");
    const database = openDatabase(databasePath);
    password = randomUUID();
    try {
      initializeAdministratorTable(database);
      await createAdministrator(database, password);
    } finally {
      database.close();
    }
    app = buildServer(databasePath);
  });

  afterEach(async () => {
    verification.wait = undefined;
    verification.started = undefined;
    try {
      await app?.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps only an Argon2id hash and does not replace the existing administrator", async () => {
    const database = openDatabase(join(directory, "test.db"));
    try {
      const originalHash = getAdministratorHash(database);
      expect(originalHash).toMatch(/^\$argon2id\$/);
      expect(await createAdministrator(database, randomUUID())).toBe(false);
      expect(getAdministratorHash(database)).toBe(originalHash);
    } finally {
      database.close();
    }
  });

  it("rejects bad credentials and invalidates a previously valid cookie after logout", async () => {
    const login = (attempt: string) => app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers,
      payload: { password: attempt },
    });
    expect((await login(randomUUID())).statusCode).toBe(401);

    const signedIn = await login(password);
    expect(signedIn.statusCode).toBe(204);
    expect(signedIn.headers["set-cookie"]).toEqual(expect.stringMatching(
      /^__Host-vordr=.*; Path=\/; HttpOnly; Secure; SameSite=Strict$/,
    ));
    const cookie = signedIn.cookies[0];
    if (!cookie) {
      throw new Error("Login did not set a cookie");
    }
    const sessionHeaders = { ...headers, cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` };
    const getSession = () => app.inject({ method: "GET", url: "/api/auth/session", headers: sessionHeaders });

    expect((await getSession()).json()).toEqual({ authenticated: true });
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: sessionHeaders })).statusCode).toBe(204);
    expect((await getSession()).json()).toEqual({ authenticated: false });
  });

  it("rejects cross-origin login and rate limits repeated attempts", async () => {
    const login = (origin: string, attempt: string) => app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { ...headers, origin },
      payload: { password: attempt },
    });
    expect((await login("http://localhost:3000", password)).statusCode).toBe(403);
    for (let index = 0; index < 5; index += 1) {
      expect((await login(headers.origin, randomUUID())).statusCode).toBe(401);
    }
    expect((await login(headers.origin, password)).statusCode).toBe(429);
  });

  it("audits authentication outcomes without logging credentials or session tokens", async () => {
    const remoteAddress = "203.0.113.42";
    const login = (attempt: string) => app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers,
      remoteAddress,
      payload: { password: attempt },
    });

    const rejectedPassword = randomUUID();
    expect((await login(rejectedPassword)).statusCode).toBe(401);
    const signedIn = await login(password);
    expect(signedIn.statusCode).toBe(204);
    const cookie = signedIn.cookies[0];
    if (!cookie) {
      throw new Error("Login did not set a cookie");
    }
    const sessionHeaders = { ...headers, cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` };
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: sessionHeaders, remoteAddress })).statusCode).toBe(204);
    for (let index = 0; index < 3; index += 1) {
      expect((await login(rejectedPassword)).statusCode).toBe(401);
    }
    expect((await login(password)).statusCode).toBe(429);

    const records: { msg?: string; event?: string; outcome?: string }[] = logRecords
      .join("").trim().split("\n").map((line) => JSON.parse(line));
    const events = records.filter((record) => record.msg === "Authentication audit");
    expect(events.map(({ event, outcome }) => ({ event, outcome }))).toEqual([
      { event: "auth.login", outcome: "rejected" },
      { event: "auth.login", outcome: "completed" },
      { event: "auth.logout", outcome: "completed" },
      ...Array.from({ length: 3 }, () => ({ event: "auth.login", outcome: "rejected" })),
      { event: "auth.login", outcome: "rate_limited" },
    ]);
    const serialized = logRecords.join("");
    expect(serialized).not.toContain(password);
    expect(serialized).not.toContain(rejectedPassword);
    expect(serialized).not.toContain(cookie.value);
    expect(serialized).not.toContain(encodeURIComponent(cookie.value));
    expect(serialized).not.toContain(remoteAddress);
  });

  it("audits password lookup errors without logging the password", async () => {
    await app.ready();
    const database = openDatabase(join(directory, "test.db"));
    try {
      database.exec("DROP TABLE administrator");
    } finally {
      database.close();
    }

    const response = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers,
      payload: { password },
    });

    expect(response.statusCode).toBe(500);
    const records: { msg?: string; event?: string; outcome?: string }[] = logRecords
      .join("").trim().split("\n").map((line) => JSON.parse(line));
    const events = records.filter((record) => record.msg === "Authentication audit" && record.event === "auth.login");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: "auth.login", outcome: "error" });
    expect(logRecords.join("")).not.toContain(password);
  });

  it("audits session replacement when the client disconnects during verification", async () => {
    const signedIn = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers,
      payload: { password },
    });
    const cookie = signedIn.cookies[0];
    if (!cookie) {
      throw new Error("Login did not set a cookie");
    }
    const sessionHeaders = { ...headers, cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` };
    const address = new URL(await app.listen({ host: "127.0.0.1", port: 0 }));
    let releaseVerification = (): void => {};
    verification.wait = new Promise<void>((resolve) => { releaseVerification = resolve; });
    const verificationStarted = new Promise<void>((resolve) => { verification.started = resolve; });
    const connectionClosed = new Promise<void>((resolve) => {
      app.server.once("connection", (socket) => socket.once("close", resolve));
    });
    const body = JSON.stringify({ password });
    const client = request({
      hostname: address.hostname,
      port: address.port,
      method: "POST",
      path: "/api/auth/login",
      headers: { ...sessionHeaders, "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    });
    client.on("error", () => {});

    const waitForEvent = async (event: Promise<void>, description: string): Promise<void> => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          event,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${description}`)), 3000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    };

    try {
      client.end(body);
      await waitForEvent(verificationStarted, "password verification to start");
      client.destroy();
      await waitForEvent(connectionClosed, "the connection to close");
      releaseVerification();

      await vi.waitFor(() => {
        const events = logRecords.map((record) => JSON.parse(record) as { event?: string; outcome?: string });
        expect(events.filter(({ event, outcome }) => event === "auth.login" && outcome === "completed")).toHaveLength(2);
      });
      expect((await app.inject({ method: "GET", url: "/api/auth/session", headers: sessionHeaders })).json())
        .toEqual({ authenticated: false });
    } finally {
      client.destroy();
      releaseVerification();
    }
  }, 15000);
});
