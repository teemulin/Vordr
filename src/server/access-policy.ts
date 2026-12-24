import type { FastifyRequest } from "fastify";
import { isIP } from "node:net";
import type { AccessConfig } from "../config/access.js";

export interface AccessPolicy {
  readonly admitsRequest: (request: FastifyRequest) => boolean;
  readonly hasAllowedOrigin: (request: FastifyRequest) => boolean;
}

function rawHeaderValues(request: FastifyRequest, name: string): string[] {
  const headers = request.raw.rawHeaders;
  const values: string[] = [];
  for (let index = 0; index + 1 < headers.length; index += 2) {
    const headerName = headers[index];
    const value = headers[index + 1];
    if (headerName?.toLowerCase() === name && value !== undefined) {
      values.push(value);
    }
  }
  return values;
}

function hasSingleHeader(request: FastifyRequest, name: string, expected: string): boolean {
  const values = rawHeaderValues(request, name);
  return values.length === 1 && values[0] === expected;
}

function isLocalOrigin(request: FastifyRequest): boolean {
  const host = request.headers.host;
  return host !== undefined &&
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) &&
    request.headers.origin === `http://${host}`;
}

export function createAccessPolicy(config: AccessConfig): AccessPolicy {
  if (config.mode === "local") {
    return { admitsRequest: () => true, hasAllowedOrigin: isLocalOrigin };
  }

  const hasAllowedOrigin = (request: FastifyRequest): boolean =>
    hasSingleHeader(request, "origin", config.publicOrigin);

  const admitsRequest = (request: FastifyRequest): boolean => {
    if (request.raw.socket.remoteAddress !== "127.0.0.1" ||
        !hasSingleHeader(request, "host", config.authority) ||
        !hasSingleHeader(request, "x-forwarded-host", config.authority) ||
        !hasSingleHeader(request, "x-forwarded-proto", "https")) {
      return false;
    }

    const addresses = rawHeaderValues(request, "x-forwarded-for");
    const address = addresses[0];
    if (addresses.length !== 1 || address === undefined || address.includes("%") || isIP(address) === 0) {
      return false;
    }

    // Navigation and read-only routes may omit Origin. State-changing
    // authentication requests and WebSocket upgrades require it separately.
    const origins = rawHeaderValues(request, "origin");
    return origins.length === 0 || hasAllowedOrigin(request);
  };

  return { admitsRequest, hasAllowedOrigin };
}
