import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it, expect, vi } from "vitest";
import * as database from "../../src/database/index.js";
import { buildServer } from "../../src/server/app.js";

describe("Fastify Server", () => {
  let app: ReturnType<typeof buildServer> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("should respond to health check endpoint", async () => {
    app = buildServer(":memory:");
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");

    expect(response.json()).toMatchObject({ status: "ok", version: expect.any(String) });
    const rootPackage: { version: string } = JSON.parse(readFileSync("package.json", "utf8"));
    const webPackage: { version: string } = JSON.parse(readFileSync("apps/web/package.json", "utf8"));
    expect(response.json().version).toBe(rootPackage.version);
    expect(webPackage.version).toBe(rootPackage.version);
  });

  it("applies security headers to health, API, and error responses", async () => {
    app = buildServer(":memory:");
    for (const url of ["/health", "/api/auth/session", "/does-not-exist"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(url === "/does-not-exist" ? 404 : 200);
      expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
      expect(response.headers["content-security-policy"]).toContain("connect-src 'self'");
      expect(response.headers["content-security-policy"]?.split(";")).toContain("style-src 'self'");
      expect(response.headers["content-security-policy"]?.split(";")).toContain("font-src 'self'");
      expect(response.headers["content-security-policy"]?.split(";")).toContain("img-src 'self'");
      expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(response.headers["content-security-policy"]).not.toContain("upgrade-insecure-requests");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["x-frame-options"]).toBe("DENY");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["strict-transport-security"]).toBeUndefined();
    }
  });

  it("serves files in dot-directories as before the static plugin upgrade", async () => {
    const root = join(process.cwd(), "apps/web/dist");
    mkdirSync(root, { recursive: true });
    const directory = mkdtempSync(join(root, ".static-test-"));
    writeFileSync(join(directory, "test.txt"), "static test");

    try {
      app = buildServer(":memory:");
      const response = await app.inject({ method: "GET", url: `/${basename(directory)}/test.txt` });
      expect(response.statusCode).toBe(200);
      expect(response.body).toBe("static test");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("initializes the database once at startup, not during HTTP requests", async () => {
    const directory = mkdtempSync(join(tmpdir(), "vordr-startup-test-"));
    const databasePath = join(directory, "test.db");
    const openDatabase = vi.spyOn(database, "openDatabase");
    const server = buildServer(databasePath);

    try {
      await server.ready();
      expect(openDatabase).toHaveBeenCalledExactlyOnceWith(databasePath);

      const reader = new DatabaseSync(databasePath, { readOnly: true });
      try {
        expect(reader.prepare("SELECT count(*) AS count FROM administrator").get()).toEqual({ count: 0 });
      } finally {
        reader.close();
      }

      for (const url of ["/health", "/api/auth/session", "/health"]) {
        expect((await server.inject({ method: "GET", url })).statusCode).toBe(200);
      }
      expect(openDatabase).toHaveBeenCalledExactlyOnceWith(databasePath);
    } finally {
      openDatabase.mockRestore();
      try {
        await server.close();
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  });
});
