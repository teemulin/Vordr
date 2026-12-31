import type { ClientMessage, ServerMessage } from "../../../src/protocol/websocket.js";

const HEARTBEAT_INTERVAL_MS = 30_000;

interface SignalingHandlers {
  readonly onOpen: () => void;
  readonly onClose: (event: CloseEvent) => void;
  readonly onTimeout: () => void;
  readonly onMessage: (message: ServerMessage) => void;
  readonly setStatusMessage: (message: string) => void;
}

interface CameraSignaling {
  readonly isOpen: () => boolean;
  readonly send: (message: ClientMessage) => void;
  readonly close: () => void;
}

function isServerMessage(value: unknown): value is ServerMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }

  if (value.type === "hello") {
    return (
      "version" in value &&
      typeof value.version === "string" &&
      "peerCount" in value &&
      typeof value.peerCount === "number"
    );
  }

  if (value.type === "pong" || value.type === "peer-left") {
    return true;
  }

  if (value.type === "error") {
    return "message" in value && value.message === "Unknown message type";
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

  return false;
}

export function createCameraSignaling({
  onOpen, onClose, onTimeout, onMessage, setStatusMessage,
}: SignalingHandlers): CameraSignaling {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const websocketUrl = `${protocol}//${window.location.host}/ws`;
  const signalingSocket = new WebSocket(websocketUrl);
  let heartbeat: number | undefined;
  let awaitingPong = false;
  let closed = false;

  const stopHeartbeat = (): void => {
    window.clearInterval(heartbeat);
    heartbeat = undefined;
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    stopHeartbeat();
    signalingSocket.close();
  };

  const sendSignalingMessage = (message: ClientMessage): void => {
    if (closed || signalingSocket.readyState !== WebSocket.OPEN) {
      return;
    }

    signalingSocket.send(JSON.stringify(message));
  };

  signalingSocket.addEventListener("open", () => {
    if (closed) return;
    heartbeat = window.setInterval(() => {
      if (awaitingPong || signalingSocket.readyState !== WebSocket.OPEN) {
        close();
        onTimeout();
        return;
      }
      awaitingPong = true;
      sendSignalingMessage({ type: "ping" });
    }, HEARTBEAT_INTERVAL_MS);
    onOpen();
  });
  signalingSocket.addEventListener("close", (event) => {
    closed = true;
    stopHeartbeat();
    onClose(event);
  });
  signalingSocket.addEventListener("error", () => {
    if (!closed) setStatusMessage("Signaling connection failed. Reload to reconnect.");
  });

  signalingSocket.addEventListener("message", (event) => {
    if (closed || typeof event.data !== "string") {
      return;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(event.data);
    } catch {
      setStatusMessage("Received invalid signaling payload.");
      return;
    }

    if (!isServerMessage(parsed)) {
      setStatusMessage("Received unsupported signaling message.");
      return;
    }
    if (parsed.type === "pong") {
      awaitingPong = false;
      return;
    }
    onMessage(parsed);
  });

  return {
    isOpen: () => !closed && signalingSocket.readyState === WebSocket.OPEN,
    send: sendSignalingMessage,
    close,
  };
}
