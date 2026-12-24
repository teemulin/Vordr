import helmet from "@fastify/helmet";
import staticPlugin from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { STATUS_CODES } from "node:http";
import { Socket } from "node:net";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getAdministratorHash, initializeAdministratorTable } from "../auth/administrator.js";
import { configureAuthentication } from "../auth/session.js";
import { localAccessConfig, type AccessConfig } from "../config/access.js";
import { APP_VERSION } from "../config/app.js";
import { databaseConfig } from "../config/database.js";
import { openDatabase } from "../database/index.js";
import { websocketPlugin } from "../plugins/websocket.js";
import { createAccessPolicy } from "./access-policy.js";
import { loggerOptions } from "./logger.js";

export function buildServer(
  databasePath = databaseConfig.path,
  accessConfig: AccessConfig = localAccessConfig,
): FastifyInstance {
  const app = Fastify({ ...loggerOptions, trustProxy: false });
  const accessPolicy = createAccessPolicy(accessConfig);
  const remoteMode = accessConfig.mode === "https-proxy";
  let database: DatabaseSync | undefined;

  app.setErrorHandler((error, request, reply) => {
    const status = typeof error === "object" && error !== null &&
      "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: STATUS_CODES[status] ?? "Request rejected" });
    }
    request.log.error({ event: "request.error" }, "Unexpected request failure");
    return reply.code(500).send({ error: "Internal Server Error" });
  });

  app.addHook("onReady", async () => {
    database = openDatabase(databasePath);
    initializeAdministratorTable(database);
  });

  app.addHook("onClose", async () => {
    database?.close();
  });

  app.register(helmet, {
    hsts: remoteMode ? { maxAge: 31536000, includeSubDomains: false, preload: false } : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'"],
        connectSrc: accessConfig.mode === "https-proxy" ? ["'self'", `wss://${accessConfig.authority}`] : ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "no-referrer" },
  });

  // Helmet installs its hooks during plugin registration. Add admission
  // immediately afterwards, before authentication and any application route.
  app.after((error) => {
    if (error) throw error;
    app.addHook("onRequest", async (request, reply) => {
      if (remoteMode) {
        reply.header("Permissions-Policy", "camera=(self), microphone=()");
      }
      if (!accessPolicy.admitsRequest(request)) {
        // An early rejection may precede the WebSocket plugin's request hook.
        // Flush the rejection and close the detached upgrade socket as well.
        const socket = request.raw.socket;
        if (request.headers.upgrade !== undefined && socket instanceof Socket) {
          reply.raw.once("finish", () => socket.destroySoon());
        }
        return reply.header("Connection", "close").header("Cache-Control", "no-store")
          .code(403).send({ error: "Forbidden" });
      }
    });

    const getSessionSignal = configureAuthentication(app, () => {
      if (!database) {
        throw new Error("Database not initialized");
      }
      return getAdministratorHash(database);
    }, accessPolicy.hasAllowedOrigin, remoteMode);

    app.register(websocketPlugin, { getSessionSignal, hasAllowedOrigin: accessPolicy.hasAllowedOrigin });
    app.register(staticPlugin, {
      root: resolve(import.meta.dirname, "../../apps/web/dist"),
      prefix: "/",
      // Preserve the v10 behavior for existing deployments.
      dotfiles: "allow",
    });

    app.get("/health", async () => ({ status: "ok", version: APP_VERSION }));
  });

  return app;
}
