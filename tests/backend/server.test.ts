import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
