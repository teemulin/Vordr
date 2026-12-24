import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";

export const testHostname = "camera.example.test";

export function createTestCertificates() {
  const directory = mkdtempSync(join(tmpdir(), "vordr-test-tls-"));
  const run = (...args: string[]) => execFileSync("openssl", args, { cwd: directory, stdio: "pipe" });
  try {
    writeFileSync(join(directory, "ca.cnf"), `
[req]
distinguished_name = dn
prompt = no
x509_extensions = ca
[dn]
CN = Vordr Ephemeral Test CA
[ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
`);
    writeFileSync(join(directory, "leaf.cnf"), `
[req]
distinguished_name = dn
prompt = no
[dn]
CN = ${testHostname}
[leaf]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:${testHostname}
`);
    run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-config", "ca.cnf", "-keyout", "ca.key", "-out", "ca.pem");
    run("req", "-new", "-newkey", "rsa:2048", "-nodes", "-config", "leaf.cnf",
      "-keyout", "leaf.key", "-out", "leaf.csr");
    run("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
      "-days", "1", "-extfile", "leaf.cnf", "-extensions", "leaf", "-out", "leaf.pem");
    return {
      ca: readFileSync(join(directory, "ca.pem")),
      cert: readFileSync(join(directory, "leaf.pem")),
      key: readFileSync(join(directory, "leaf.key")),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function responseHead(response: IncomingMessage): string {
  const lines = [`HTTP/1.1 ${response.statusCode ?? 502} ${response.statusMessage ?? ""}`];
  for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
    lines.push(`${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}`);
  }
  return lines.join("\r\n") + "\r\n\r\n";
}

// An isolated TLS terminator, not a production proxy implementation.
// Only the fixture sets forwarded metadata; no request is sent off loopback.
export async function createTestProxy(certificates: ReturnType<typeof createTestCertificates>) {
  let upstreamPort = 0;
  const sockets = new Set<Duplex>();

  const track = (socket: Duplex): void => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  };

  const forward = (incoming: IncomingMessage) => {
    const headers = { ...incoming.headers };
    for (const name of Object.keys(headers)) {
      if (name.startsWith("x-forwarded-") || name === "forwarded" || name.startsWith("tailscale-")) {
        delete headers[name];
      }
    }
    headers["x-forwarded-host"] = headers.host;
    headers["x-forwarded-proto"] = "https";
    headers["x-forwarded-for"] = incoming.socket.remoteAddress;
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: upstreamPort,
      method: incoming.method ?? "GET",
      path: incoming.url ?? "/",
      headers,
      agent: false,
    });
    request.once("socket", track);
    return request;
  };

  const server = createServer({ key: certificates.key, cert: certificates.cert }, (incoming, outgoing) => {
    const upstream = forward(incoming);
    upstream.on("response", (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    upstream.on("error", () => {
      if (!outgoing.headersSent) {
        outgoing.writeHead(502);
      }
      outgoing.end();
    });
    incoming.pipe(upstream);
  });

  server.on("connection", track);
  server.on("upgrade", (incoming, client, head) => {
    track(client);
    const upstream = forward(incoming);
    client.on("error", () => upstream.destroy());
    client.once("close", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    upstream.on("response", (response) => {
      client.write(responseHead(response));
      response.pipe(client);
    });
    upstream.on("upgrade", (response, socket, upstreamHead) => {
      track(socket);
      client.write(responseHead(response));
      if (upstreamHead.length > 0) client.write(upstreamHead);
      if (head.length > 0) socket.write(head);
      socket.on("error", () => client.destroy());
      client.on("error", () => socket.destroy());
      socket.once("close", () => client.destroy());
      client.once("close", () => socket.destroy());
      client.pipe(socket).pipe(client);
    });
    upstream.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Missing test proxy address");
  }
  return {
    port: address.port,
    origin: `https://${testHostname}:${address.port}`,
    setUpstreamPort: (port: number) => { upstreamPort = port; },
    close: async () => {
      const closed = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      await closed;
    },
  };
}
