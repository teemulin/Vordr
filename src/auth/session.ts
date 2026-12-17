import rateLimit from "@fastify/rate-limit";
import secureSession from "@fastify/secure-session";
import { verify } from "@node-rs/argon2";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { MAX_PASSWORD_LENGTH } from "./administrator.js";

const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;

declare module "@fastify/secure-session" {
  interface SessionData {
    id: string;
  }
}

interface ActiveSession {
  readonly controller: AbortController;
  readonly timer: NodeJS.Timeout;
}

export function isLocalOrigin(request: FastifyRequest): boolean {
  const host = request.headers.host;
  return host !== undefined &&
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) &&
    request.headers.origin === `http://${host}`;
}

function getSessionId(request: FastifyRequest): string | undefined {
  return request.session.get("id");
}

export function configureAuthentication(
  app: FastifyInstance,
  getPasswordHash: () => string | undefined,
): (request: FastifyRequest) => AbortSignal | undefined {
  const sessions = new Map<string, ActiveSession>();
  const auditedRequests = new WeakSet<FastifyRequest>();

  function revokeSession(id: string | undefined): void {
    if (id === undefined) {
      return;
    }
    const session = sessions.get(id);
    if (session) {
      sessions.delete(id);
      clearTimeout(session.timer);
      session.controller.abort();
    }
  }

  function getSessionSignal(request: FastifyRequest): AbortSignal | undefined {
    const id = getSessionId(request);
    return id === undefined ? undefined : sessions.get(id)?.controller.signal;
  }

  app.register(secureSession, {
    key: randomBytes(32),
    cookieName: "__Host-vordr",
    expiry: SESSION_LIFETIME_SECONDS,
    cookie: { path: "/", httpOnly: true, secure: true, sameSite: "strict", maxAge: SESSION_LIFETIME_SECONDS },
  });
  app.addHook("onClose", async () => {
    for (const id of sessions.keys()) {
      revokeSession(id);
    }
  });

  app.register(async (auth) => {
    await auth.register(rateLimit, { global: false });
    auth.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (request.method === "POST" && !isLocalOrigin(request)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
    });

    auth.addHook("onSend", async (request, reply) => {
      const path = request.routeOptions.url;
      if (auditedRequests.has(request) || request.method !== "POST" ||
          (path !== "/api/auth/login" && path !== "/api/auth/logout")) {
        return;
      }

      auditedRequests.add(request);
      const event = path === "/api/auth/login" ? "auth.login" : "auth.logout";
      const outcome = reply.statusCode >= 500 ? "error" : reply.statusCode === 429 ? "rate_limited" :
        reply.statusCode >= 400 ? "rejected" : "completed";
      app.log.info({ event, outcome }, "Authentication audit");
    });

    auth.get("/session", async (request) => ({
      authenticated: getSessionSignal(request) !== undefined,
    }));

    auth.post<{ Body: { password: string } }>("/login", {
      bodyLimit: 2048,
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: { type: "string", minLength: 1, maxLength: MAX_PASSWORD_LENGTH } },
        },
      },
    }, async (request, reply) => {
      const passwordHash = getPasswordHash();
      if (!passwordHash || !await verify(passwordHash, request.body.password)) {
        return reply.code(401).send({ error: "Invalid credentials" });
      }

      revokeSession(getSessionId(request));
      const id = randomUUID();
      const timer = setTimeout(() => revokeSession(id), SESSION_LIFETIME_SECONDS * 1000).unref();
      sessions.set(id, { controller: new AbortController(), timer });
      request.session.set("id", id);
      return reply.code(204).send();
    });

    auth.post("/logout", async (request, reply) => {
      revokeSession(getSessionId(request));
      request.session.delete();
      return reply.code(204).send();
    });
  }, { prefix: "/api/auth" });

  return getSessionSignal;
}
