import { LogController } from "fastify";

export const loggerOptions = {
  logger: { redact: { paths: ["err", "req", "res", "headers", "path", "url"], remove: true } },
  logController: new LogController({ disableRequestLogging: true }),
};
