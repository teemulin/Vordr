import helmet from "@fastify/helmet";
import staticPlugin from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { STATUS_CODES } from "node:http";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getAdministratorHash, initializeAdministratorTable } from "../auth/administrator.js";
import { configureAuthentication } from "../auth/session.js";
import { APP_VERSION } from "../config/app.js";
import { databaseConfig } from "../config/database.js";
import { openDatabase } from "../database/index.js";
import { websocketPlugin } from "../plugins/websocket.js";
import { loggerOptions } from "./logger.js";

export function buildServer(databasePath = databaseConfig.path): FastifyInstance {
  const app = Fastify(loggerOptions);
  let database: DatabaseSync | undefined;

  app.setErrorHandler((error, request, reply) => {
    const status = typeof error === "object" && error !== null &&
      "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: STATUS_CODES[status] ?? "Request rejected" });
    }
    request.log.error(error);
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
    hsts: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "no-referrer" },
  });

  const getSessionSignal = configureAuthentication(app, () => {
    if (!database) {
      throw new Error("Database not initialized");
    }
    return getAdministratorHash(database);
  });

  app.register(websocketPlugin, { getSessionSignal });
  app.register(staticPlugin, {
    root: resolve(import.meta.dirname, "../../apps/web/dist"),
    prefix: "/",
    // Preserve the v10 behavior for existing deployments.
    dotfiles: "allow",
  });

  app.get("/health", async () => ({ status: "ok", version: APP_VERSION }));

  return app;
}
