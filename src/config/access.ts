import { isIP } from "node:net";

export type AccessConfig =
  | { readonly mode: "local" }
  | {
      readonly mode: "https-proxy";
      readonly publicOrigin: string;
      readonly authority: string;
    };

export const localAccessConfig: AccessConfig = Object.freeze({ mode: "local" });

export function parseAccessConfig(environment: NodeJS.ProcessEnv): AccessConfig {
  const mode = environment.VORDR_ACCESS_MODE;
  const publicOrigin = environment.VORDR_PUBLIC_ORIGIN;

  if (mode === undefined || mode === "local") {
    if (publicOrigin !== undefined) {
      throw new Error("VORDR_PUBLIC_ORIGIN is only allowed in https-proxy mode");
    }
    return localAccessConfig;
  }

  if (mode !== "https-proxy") {
    throw new Error("VORDR_ACCESS_MODE must be local or https-proxy");
  }

  if (publicOrigin === undefined) {
    throw new Error("VORDR_PUBLIC_ORIGIN is required in https-proxy mode");
  }

  const invalidOrigin = (): Error => new Error("VORDR_PUBLIC_ORIGIN must be one canonical HTTPS DNS origin");
  let url: URL;
  try {
    url = new URL(publicOrigin);
  } catch {
    throw invalidOrigin();
  }
  const dnsLabels = url.hostname.split(".");
  if (url.protocol !== "https:" || url.origin !== publicOrigin || url.port === "0" ||
      isIP(url.hostname) !== 0 || url.hostname.length > 253 || dnsLabels.length < 2 ||
      dnsLabels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw invalidOrigin();
  }
  return Object.freeze({ mode, publicOrigin, authority: url.host });
}
