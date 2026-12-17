import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { buildServer } from "../../src/server/app.js";

describe("Fastify Server", () => {
  let app: ReturnType<typeof buildServer>;

  beforeEach(() => {
    app = buildServer(":memory:");
  });

  afterEach(async () => {
    await app.close();
  });

  it("should create a Fastify application", () => {
    expect(app).toBeDefined();
    expect(app.ready).toBeDefined();
  });

  it("should respond to health check endpoint", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");

    expect(response.json()).toMatchObject({ status: "ok", version: expect.any(String) });
  });
});
