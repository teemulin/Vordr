import type { ClientMessage, ServerMessage } from "../../../src/protocol/websocket.js";

interface SignalingHandlers {
  readonly onOpen: () => void;
  readonly onClose: (event: CloseEvent) => void;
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
  onOpen, onClose, onMessage, setStatusMessage,
}: SignalingHandlers): CameraSignaling {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const websocketUrl = `${protocol}//${window.location.host}/ws`;
  const signalingSocket = new WebSocket(websocketUrl);

  const sendSignalingMessage = (message: ClientMessage): void => {
    if (signalingSocket.readyState !== WebSocket.OPEN) {
      return;
    }

    signalingSocket.send(JSON.stringify(message));
  };

  signalingSocket.addEventListener("open", onOpen);
  signalingSocket.addEventListener("close", onClose);
  signalingSocket.addEventListener("error", () => {
    setStatusMessage("Signaling connection failed.");
  });

  signalingSocket.addEventListener("message", (event) => {
    if (typeof event.data !== "string") {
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
    onMessage(parsed);
  });

  return {
    isOpen: () => signalingSocket.readyState === WebSocket.OPEN,
    send: sendSignalingMessage,
    close: () => { signalingSocket.close(); },
  };
}
