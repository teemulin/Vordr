import type { ServerMessage } from "../../../src/protocol/websocket.js";
import { createCameraPeer } from "./camera-peer.js";
import { createCameraSignaling } from "./camera-signaling.js";
import { createCameraView } from "./camera-view.js";
import { createLocalCamera } from "./local-camera.js";

const app = document.querySelector<HTMLElement>("#app");

if (app === null) {
  throw new Error("Missing #app container");
}

const view = createCameraView(app);
const { startCameraButton, signOutButton, setStatusMessage } = view;
startCameraButton.disabled = true;
const localCamera = createLocalCamera();
let connectionInterrupted = false;
const signalingClosedMessage = "Signaling connection closed. Reload to reconnect.";

const signaling = createCameraSignaling({
  onOpen: () => {
    startCameraButton.disabled = false;
    signaling.send({ type: "hello" });
  },
  onClose: (event) => {
    stopCamera();
    startCameraButton.disabled = true;
    if (event.code === 1008) {
      window.location.reload();
      return;
    }
    if (!connectionInterrupted) {
      setStatusMessage(signalingClosedMessage);
    }
  },
  onTimeout: () => interruptConnection("Signaling connection timed out. Reload to reconnect."),
  onMessage: (message) => {
    if (connectionInterrupted) {
      return;
    }
    const connection = peer.getConnection();
    void handleSignalingMessage(message).catch(() => {
      if (connection === peer.getConnection() && connection.signalingState !== "closed") {
        setStatusMessage("Signaling failed.");
      }
    });
  },
  setStatusMessage: (message) => {
    if (!connectionInterrupted) {
      setStatusMessage(message);
    }
  },
});
const peer = createCameraPeer(signaling.send, view.setRemotePreview, setStatusMessage, (state) => {
  interruptConnection(`Peer connection ${state}. Reload to reconnect.`);
});

const interruptConnection = (message: string): void => {
  if (connectionInterrupted) {
    return;
  }
  connectionInterrupted = true;
  stopCamera();
  startCameraButton.disabled = true;
  // Closing signaling releases the slot and tells the other browser to stop media too.
  signaling.close();
  setStatusMessage(message);
};

const stopCamera = (): void => {
  peer.close();
  localCamera.stop();
  view.setLocalPreview(null);
  view.setRemotePreview(null);
};

const handleSignalingMessage = async (message: ServerMessage): Promise<void> => {
  if (message.type === "peer-left") {
    stopCamera();
    peer.reset();
    startCameraButton.disabled = false;
    setStatusMessage("Peer left. Start the camera again to reconnect.");
    return;
  }

  if (message.type === "error") {
    setStatusMessage("Signaling message was rejected.");
    return;
  }

  await peer.handleMessage(message, localCamera.getStream());
};

const startCamera = async (): Promise<void> => {
  if (connectionInterrupted || localCamera.getStream() !== null) {
    return;
  }
  // The socket may enter CLOSING before the browser dispatches its close event.
  if (!signaling.isOpen()) {
    interruptConnection(signalingClosedMessage);
    return;
  }

  setStatusMessage("");

  const connection = peer.getConnection();
  const isCurrent = (): boolean => !connectionInterrupted && signaling.isOpen() &&
    connection === peer.getConnection() && connection.signalingState !== "closed";
  startCameraButton.disabled = true;
  try {
    await localCamera.capture(isCurrent, (stream) => {
      view.setLocalPreview(stream);
      peer.attachLocalVideoTracks(stream);
      signaling.send({ type: "hello" });
    });
  } catch (error: unknown) {
    if (!isCurrent()) {
      return;
    }
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      setStatusMessage("Camera permission was denied.");
      return;
    }

    if (error instanceof DOMException && error.name === "NotFoundError") {
      setStatusMessage("No camera device found.");
      return;
    }

    setStatusMessage("Unable to start camera.");
  } finally {
    if (!connectionInterrupted && connection === peer.getConnection() && connection.signalingState !== "closed") {
      if (signaling.isOpen()) {
        startCameraButton.disabled = false;
      } else {
        interruptConnection(signalingClosedMessage);
      }
    }
  }
};

startCameraButton.addEventListener("click", () => {
  void startCamera();
});

signOutButton.addEventListener("click", () => {
  stopCamera();
  startCameraButton.disabled = true;
  signOutButton.disabled = true;
  signaling.close();
  void fetch("/api/auth/logout", { method: "POST" }).then((response) => {
    if (!response.ok) {
      throw new Error("Sign out failed");
    }
    window.location.reload();
  }).catch(() => {
    signOutButton.disabled = false;
    setStatusMessage("Unable to sign out. Try again.");
  });
});
