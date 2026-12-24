import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseAccessConfig } from "../../src/config/access.js";
import { appConfig } from "../../src/config/app.js";
import { buildServer } from "../../src/server/app.js";

const origin = "https://camera.example.test:8443";
const authority = "camera.example.test:8443";
const remoteConfig = parseAccessConfig({ VORDR_ACCESS_MODE: "https-proxy", VORDR_PUBLIC_ORIGIN: origin });
const validHeaders = {
  host: authority,
  "x-forwarded-host": authority,
  "x-forwarded-proto": "https",
  "x-forwarded-for": "192.0.2.10",
};

describe("access configuration", () => {
  it("defaults to local mode and a loopback-only production listener", () => {
    expect(parseAccessConfig({})).toEqual({ mode: "local" });
    expect(parseAccessConfig({ VORDR_ACCESS_MODE: "local" })).toEqual({ mode: "local" });
    expect(appConfig.host).toBe("127.0.0.1");
    expect(appConfig.port).toBe(3000);
  });

  it("fails closed at the actual entry point before binding on an invalid mode", () => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts"], {
      env: { ...process.env, VORDR_ACCESS_MODE: "invalid" },
      encoding: "utf8", timeout: 5000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("VORDR_ACCESS_MODE must be local or https-proxy");
    expect(result.stdout).not.toContain("Server listening");
  });
  it("accepts exactly a canonical HTTPS DNS authority", () => {
    expect(remoteConfig).toEqual({ mode: "https-proxy", publicOrigin: origin, authority });
    expect(parseAccessConfig({
      VORDR_ACCESS_MODE: "https-proxy", VORDR_PUBLIC_ORIGIN: "https://camera.example.test",
    })).toEqual({ mode: "https-proxy", publicOrigin: "https://camera.example.test", authority: "camera.example.test" });
  });

  it.each([
    { VORDR_ACCESS_MODE: "" },
    { VORDR_ACCESS_MODE: "invalid" },
    { VORDR_PUBLIC_ORIGIN: origin },
    { VORDR_ACCESS_MODE: "local", VORDR_PUBLIC_ORIGIN: "" },
    { VORDR_ACCESS_MODE: "https-proxy" },
  ])("rejects ambiguous or incomplete configuration: %j", (env) => {
    expect(() => parseAccessConfig(env)).toThrow();
  });

  it.each([
    "", "http://camera.example.test", "https://camera.example.test/",
    "https://camera.example.test/path", "https://camera.example.test?query", "https://camera.example.test#fragment",
    "https://user:pass@camera.example.test", "https://*.example.test", "https://127.0.0.1", "https://[::1]",
    "https://localhost", "https://Camera.example.test", "https://camera.example.test:443",
    "https://camera.example.test.", "https://-camera.example.test", "https://camera_.example.test",
    " https://camera.example.test", "https://camera.example.test:65536", "https://camera.example.test:0",
  ])("rejects non-canonical or invalid origin %s", (publicOrigin) => {
    expect(() => parseAccessConfig({ VORDR_ACCESS_MODE: "https-proxy", VORDR_PUBLIC_ORIGIN: publicOrigin })).toThrow();
  });
});

describe("HTTPS proxy policy", () => {
  it("accepts exact metadata without requiring Origin for navigation, and applies remote-only security headers", async () => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      const response = await app.inject({ method: "GET", url: "/health", headers: validHeaders });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-security-policy"]?.split(";")).toContain(`connect-src 'self' wss://${authority}`);
      expect(response.headers["content-security-policy"]?.split(";")).toContain("frame-ancestors 'none'");
      expect(response.headers["strict-transport-security"]).toBe("max-age=31536000");
      expect(response.headers["permissions-policy"]).toBe("camera=(self), microphone=()");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.headers["x-frame-options"]).toBe("DENY");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect((await app.inject({
        method: "GET", url: "/api/auth/session", headers: { ...validHeaders, origin, "x-forwarded-for": "2001:db8::1" },
      })).json()).toEqual({ authenticated: false });
    } finally {
      await app.close();
    }
  });

  it.each([
    ["host", "127.0.0.1:3000"], ["host", [authority, authority]],
    ["x-forwarded-host", "foreign.example.test"], ["x-forwarded-host", [authority, authority]],
    ["x-forwarded-host", `${authority}, ${authority}`],
    ["x-forwarded-proto", "http"], ["x-forwarded-proto", ["https", "https"]],
    ["x-forwarded-proto", "http, https"],
    ["x-forwarded-for", "192.0.2.1:80"], ["x-forwarded-for", "192.0.2.1, 192.0.2.2"],
    ["x-forwarded-for", ["192.0.2.1", "192.0.2.2"]], ["x-forwarded-for", "fe80::1%eth0"],
    ["x-forwarded-for", "not-an-address"], ["origin", "null"], ["origin", "https://foreign.example.test"],
    ["origin", [origin, origin]], ["origin", `${origin}, ${origin}`],
  ] as const)("rejects invalid or repeated %s header", async (name, value) => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      const response = await app.inject({
        method: "GET", url: "/health", headers: { ...validHeaders, [name]: Array.isArray(value) ? [...value] : value },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "Forbidden" });
    } finally {
      await app.close();
    }
  });

  it.each(Object.keys(validHeaders))("rejects absent %s metadata", async (name) => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      const headers: Record<string, string> = { ...validHeaders };
      delete headers[name];
      expect((await app.inject({ method: "GET", url: "/health", headers })).statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("rejects a non-loopback TCP peer even if all forwarded metadata is correct", async () => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      expect((await app.inject({
        method: "GET", url: "/health", headers: validHeaders, remoteAddress: "192.0.2.50",
      })).statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("requires Origin for authentication POSTs and ignores forwarded identity", async () => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      for (const url of ["/api/auth/login", "/api/auth/logout"]) {
        expect((await app.inject({
          method: "POST", url, headers: validHeaders, payload: { password: "synthetic-password" },
        })).statusCode).toBe(403);
      }
      const response = await app.inject({
        method: "GET", url: "/api/auth/session",
        headers: { ...validHeaders, "tailscale-user-login": "synthetic@example.test" },
      });
      expect(response.json()).toEqual({ authenticated: false });
      expect(response.headers["cache-control"]).toContain("no-store");
    } finally {
      await app.close();
    }
  });

  it("does not allow forwarded addresses to reset the shared login rate limit", async () => {
    const app = buildServer(":memory:", remoteConfig);
    try {
      for (let index = 1; index <= 6; index++) {
        const response = await app.inject({
          method: "POST", url: "/api/auth/login",
          headers: { ...validHeaders, origin, "x-forwarded-for": `192.0.2.${index}` },
          payload: { password: "synthetic-password" },
        });
        expect(response.statusCode).toBe(index <= 5 ? 401 : 429);
      }
    } finally {
      await app.close();
    }
  });

  it("retains local mode and never derives its authority from forwarded metadata", async () => {
    const app = buildServer(":memory:");
    try {
      expect((await app.inject({
        method: "POST", url: "/api/auth/login", headers: { ...validHeaders, origin },
        payload: { password: "synthetic-password" },
      })).statusCode).toBe(403);
      const response = await app.inject({ method: "GET", url: "/health", headers: validHeaders });
      expect(response.statusCode).toBe(200);
      expect(response.headers["strict-transport-security"]).toBeUndefined();
      expect(response.headers["permissions-policy"]).toBeUndefined();
      expect(response.headers["content-security-policy"]?.split(";")).toContain("connect-src 'self'");
    } finally {
      await app.close();
    }
  });
});
