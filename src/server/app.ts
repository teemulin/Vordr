import staticPlugin from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../config/app.js";
import { databaseConfig } from "../config/database.js";
import { openDatabase } from "../database/index.js";
import { websocketPlugin } from "../plugins/websocket.js";
import { loggerOptions } from "./logger.js";

export function buildServer(databasePath = databaseConfig.path): FastifyInstance {
  const app = Fastify(loggerOptions);
  let database: DatabaseSync | undefined;

  app.setErrorHandler((error, request, reply) => {
    request.log.error(error);

    return reply.status(500).send({ error: "Internal Server Error" });
  });

  app.addHook("onReady", async () => {
    database = openDatabase(databasePath);
  });

  app.addHook("onClose", async () => {
    database?.close();
  });

  app.register(websocketPlugin);
  app.register(staticPlugin, {
    root: resolve(import.meta.dirname, "../../apps/web/dist"),
    prefix: "/",
  });

  app.get("/health", async () => ({ status: "ok", version: APP_VERSION }));

  return app;
}
