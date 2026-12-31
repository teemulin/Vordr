import { randomBytes } from "node:crypto";
import websocket from "@fastify/websocket";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { APP_VERSION } from "../config/app.js";
import type { ClientMessage, ServerMessage } from "../protocol/websocket.js";

const HEARTBEAT_INTERVAL_MS = 30_000;

type ConnectedSocket = {
  readonly readyState: number;
  send: (data: string) => void;
};

interface WebSocketOptions {
  readonly hasAllowedOrigin: (request: FastifyRequest) => boolean;
  readonly getSessionSignal: (request: FastifyRequest) => AbortSignal | undefined;
}

function isClientMessage(value: unknown): value is ClientMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }

  if (value.type === "hello" || value.type === "ping") {
    return true;
  }

  if ((value.type === "offer" || value.type === "answer") && "sdp" in value) {
    return typeof value.sdp === "string";
  }

  if (value.type === "ice-candidate") {
    return (
      "candidate" in value &&
      typeof value.candidate === "string" &&
      "sdpMid" in value &&
      (typeof value.sdpMid === "string" || value.sdpMid === null) &&
      "sdpMLineIndex" in value &&
      (typeof value.sdpMLineIndex === "number" || value.sdpMLineIndex === null) &&
      "usernameFragment" in value &&
      (typeof value.usernameFragment === "string" || value.usernameFragment === null)
    );
  }

  return (
    false
  );
}

function parseMessage(data: unknown): unknown {
  if (Buffer.isBuffer(data)) {
    return JSON.parse(data.toString("utf8"));
  }

  if (data instanceof ArrayBuffer) {
    return JSON.parse(Buffer.from(data).toString("utf8"));
  }

  if (Array.isArray(data) && data.every(Buffer.isBuffer)) {
    return JSON.parse(Buffer.concat(data).toString("utf8"));
  }

  throw new SyntaxError("WebSocket message is not valid JSON text");
}

function createResponse(
  message: Extract<ClientMessage, { readonly type: "hello" | "ping" }>,
  peerCount: number,
): ServerMessage {
  if (message.type === "hello") {
    return { type: "hello", version: APP_VERSION, peerCount };
  }

  return { type: "pong" };
}

export const websocketPlugin: FastifyPluginAsync<WebSocketOptions> = async (app, { getSessionSignal, hasAllowedOrigin }) => {
  await app.register(websocket, {
    errorHandler: (_error, socket, request) => {
      request.log.error({ event: "signaling.error" }, "Unexpected signaling failure");
      socket.terminate();
    },
  });
  const clients = new Set<ConnectedSocket>();

  function broadcast(sender: ConnectedSocket, message: ServerMessage): void {
    const payload = JSON.stringify(message);
    for (const client of clients) {
      if (client !== sender && client.readyState === 1) {
        client.send(payload);
      }
    }
  }

  app.get("/ws", {
    websocket: true,
    preValidation: async (request, reply) => {
      if (!hasAllowedOrigin(request)) {
        return reply.code(403).send({ error: "Forbidden" });
      }
      if (!getSessionSignal(request)) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      if (clients.size >= 2) {
        return reply.code(503).send({ error: "Signaling capacity reached" });
      }
    },
  }, (socket, request) => {
    const session = getSessionSignal(request);
    if (!session) {
      socket.close(1008, "Session ended");
      return;
    }
    if (clients.size >= 2) {
      socket.close(1013, "Signaling capacity reached");
      return;
    }
    clients.add(socket);
    app.log.info("WebSocket client connected");

    // A transport can disappear without delivering a WebSocket close frame.
    let pendingPing: Buffer | undefined;
    socket.on("pong", (payload: Buffer) => {
      if (pendingPing?.equals(payload)) pendingPing = undefined;
    });
    const heartbeat = setInterval(() => {
      if (pendingPing !== undefined || socket.readyState !== 1) {
        disconnect();
        socket.terminate();
        return;
      }
      pendingPing = randomBytes(16);
      socket.ping(pendingPing);
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref();

    const disconnect = (): void => {
      clearInterval(heartbeat);
      if (clients.delete(socket)) {
        broadcast(socket, { type: "peer-left" });
        app.log.info("WebSocket client disconnected");
      }
    };
    const endSession = (): void => {
      disconnect();
      socket.close(1008, "Session ended");
    };
    session.addEventListener("abort", endSession, { once: true });
    let hasReceivedHello = false;

    socket.on("message", (data: unknown) => {
      if (session.aborted) {
        return;
      }
      let message: unknown;

      try {
        message = parseMessage(data);
      } catch {
        app.log.warn({ event: "signaling.invalid_payload" }, "Invalid WebSocket message received");
        socket.close(1007, "Invalid JSON");
        return;
      }

      if (!isClientMessage(message)) {
        socket.send(JSON.stringify({ type: "error", message: "Unknown message type" }));
        return;
      }

      if (message.type === "hello" || message.type === "ping") {
        const response = createResponse(message, clients.size);
        socket.send(JSON.stringify(response));
        // A waiting camera needs to learn that its viewer has joined. Only
        // announce the first hello; later requests may trigger negotiation.
        if (message.type === "hello" && !hasReceivedHello) {
          hasReceivedHello = true;
          broadcast(socket, response);
        }
        return;
      }

      broadcast(socket, message);
    });

    socket.on("close", () => {
      session.removeEventListener("abort", endSession);
      disconnect();
    });
  });
};
