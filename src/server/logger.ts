import { LogController } from "fastify";

export const loggerOptions = {
  logger: true,
  logController: new LogController({ disableRequestLogging: true }),
} as const;
