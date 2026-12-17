import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdministrator, getAdministratorHash, initializeAdministratorTable } from "../../src/auth/administrator.js";
import { openDatabase } from "../../src/database/index.js";
import { buildServer } from "../../src/server/app.js";

const headers = { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" };

describe("administrator authentication", () => {
  let app: ReturnType<typeof buildServer>;
  let directory: string;
  let password: string;

  beforeEach(async () => {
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
    const audit = vi.spyOn(app.log, "info");
    try {
      const login = (attempt: string) => app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers,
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
      expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: sessionHeaders })).statusCode).toBe(204);
      for (let index = 0; index < 3; index += 1) {
        expect((await login(rejectedPassword)).statusCode).toBe(401);
      }
      expect((await login(password)).statusCode).toBe(429);

      const events = audit.mock.calls.filter((call) => call[1] === "Authentication audit");
      expect(events.map((call) => call[0])).toEqual([
        { event: "auth.login", outcome: "rejected" },
        { event: "auth.login", outcome: "completed" },
        { event: "auth.logout", outcome: "completed" },
        ...Array.from({ length: 3 }, () => ({ event: "auth.login", outcome: "rejected" })),
        { event: "auth.login", outcome: "rate_limited" },
      ]);
      const serialized = JSON.stringify(audit.mock.calls);
      expect(serialized).not.toContain(password);
      expect(serialized).not.toContain(rejectedPassword);
      expect(serialized).not.toContain(cookie.value);
      expect(serialized).not.toContain("127.0.0.1");
    } finally {
      audit.mockRestore();
    }
  });
});
