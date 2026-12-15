import type { ClientMessage, ServerMessage } from "../../../src/protocol/websocket.js";

const app = document.querySelector<HTMLElement>("#app");

if (app === null) {
  throw new Error("Missing #app container");
}

app.innerHTML = `
  <main>
    <section>
      <h1>Vordr</h1>
      <button type="button" id="start-camera">Start Camera</button>
      <button type="button" id="sign-out">Sign out</button>
      <p role="status" aria-live="polite"></p>
    </section>
    <section aria-label="Camera preview">
      <video autoplay playsinline muted></video>
    </section>
    <section aria-label="Remote preview">
      <video autoplay playsinline muted></video>
    </section>
  </main>
`;

const startCameraButton = app.querySelector<HTMLButtonElement>("#start-camera");
const signOutButton = app.querySelector<HTMLButtonElement>("#sign-out");
const localPreviewVideo = app.querySelector<HTMLVideoElement>('section[aria-label="Camera preview"] video');
const remotePreviewVideo = app.querySelector<HTMLVideoElement>('section[aria-label="Remote preview"] video');
const statusMessage = app.querySelector<HTMLParagraphElement>('p[role="status"]');

if (startCameraButton === null || signOutButton === null ||
    localPreviewVideo === null || remotePreviewVideo === null || statusMessage === null) {
  throw new Error("Missing required UI elements");
}

const setStatusMessage = (message: string): void => {
  statusMessage.textContent = message;
};

const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const websocketUrl = `${protocol}//${window.location.host}/ws`;
const signalingSocket = new WebSocket(websocketUrl);
let peerConnection = createPeerConnection(remotePreviewVideo);
let localCameraStream: MediaStream | null = null;
const pendingIceCandidates: RTCIceCandidateInit[] = [];
let canCreateOffer = false;
let isCreatingOffer = false;
let isDataChannelCreated = false;
startCameraButton.disabled = true;

const stopCamera = (): void => {
  peerConnection.close();
  for (const track of localCameraStream?.getTracks() ?? []) {
    track.stop();
  }
  localCameraStream = null;
  localPreviewVideo.srcObject = null;
  remotePreviewVideo.srcObject = null;
};

signOutButton.addEventListener("click", () => {
  stopCamera();
  startCameraButton.disabled = true;
  signOutButton.disabled = true;
  signalingSocket.close();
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

const attachLocalVideoTracks = (stream: MediaStream): void => {
  for (const track of stream.getVideoTracks()) {
    const trackAlreadyAdded = peerConnection
      .getSenders()
      .some((sender) => sender.track?.id === track.id);

    if (trackAlreadyAdded) {
      continue;
    }

    peerConnection.addTrack(track, stream);
  }
};

const startCamera = async (): Promise<void> => {
  if (localPreviewVideo.srcObject instanceof MediaStream) {
    return;
  }

  setStatusMessage("");

  const connection = peerConnection;
  startCameraButton.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (connection !== peerConnection || connection.signalingState === "closed") {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    localCameraStream = stream;
    localPreviewVideo.srcObject = stream;
    attachLocalVideoTracks(stream);
    sendSignalingMessage({ type: "hello" });
  } catch (error: unknown) {
    if (connection !== peerConnection || connection.signalingState === "closed") {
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
    if (connection === peerConnection && signalingSocket.readyState === WebSocket.OPEN) {
      startCameraButton.disabled = false;
    }
  }
};

startCameraButton.addEventListener("click", () => {
  void startCamera();
});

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

const sendSignalingMessage = (message: ClientMessage): void => {
  if (signalingSocket.readyState !== WebSocket.OPEN) {
    return;
  }

  signalingSocket.send(JSON.stringify(message));
};

const createOffer = async (): Promise<void> => {
  if (!canCreateOffer || isCreatingOffer || peerConnection.signalingState !== "stable") {
    return;
  }

  const connection = peerConnection;
  isCreatingOffer = true;

  try {
    if (!isDataChannelCreated) {
      connection.createDataChannel("vordr-bootstrap");
      isDataChannelCreated = true;
    }

    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    if (connection !== peerConnection) {
      return;
    }

    if (connection.localDescription === null) {
      setStatusMessage("Unable to create SDP offer.");
      return;
    }

    sendSignalingMessage({ type: "offer", sdp: connection.localDescription.sdp });
  } catch {
    if (connection === peerConnection && connection.signalingState !== "closed") {
      setStatusMessage("Unable to create SDP offer.");
    }
  } finally {
    if (connection === peerConnection) {
      isCreatingOffer = false;
    }
  }
};

const setRemoteDescription = async (
  connection: RTCPeerConnection, description: RTCSessionDescriptionInit,
): Promise<void> => {
  await connection.setRemoteDescription(description);
  if (connection === peerConnection) {
    for (const candidate of pendingIceCandidates.splice(0)) {
      await connection.addIceCandidate(candidate);
    }
  }
};

const handleOffer = async (sdp: string): Promise<void> => {
  const connection = peerConnection;
  if (localCameraStream !== null) {
    attachLocalVideoTracks(localCameraStream);
  }

  await setRemoteDescription(connection, { type: "offer", sdp });
  const answer = await connection.createAnswer();
  await connection.setLocalDescription(answer);
  if (connection !== peerConnection) {
    return;
  }

  if (connection.localDescription === null) {
    setStatusMessage("Unable to create SDP answer.");
    return;
  }

  sendSignalingMessage({ type: "answer", sdp: connection.localDescription.sdp });
};

const handleIceCandidate = async (message: Extract<ServerMessage, { readonly type: "ice-candidate" }>): Promise<void> => {
  const candidate: RTCIceCandidateInit = {
    candidate: message.candidate,
    sdpMid: message.sdpMid,
    sdpMLineIndex: message.sdpMLineIndex,
    usernameFragment: message.usernameFragment,
  };
  if (peerConnection.remoteDescription === null) {
    pendingIceCandidates.push(candidate);
    return;
  }
  await peerConnection.addIceCandidate(candidate);
};

function createPeerConnection(remoteVideo: HTMLVideoElement): RTCPeerConnection {
  const connection = new RTCPeerConnection();
  connection.addEventListener("icecandidate", (event) => {
    if (event.candidate === null || connection !== peerConnection) {
      return;
    }

    sendSignalingMessage({
      type: "ice-candidate",
      candidate: event.candidate.candidate,
      sdpMid: event.candidate.sdpMid,
      sdpMLineIndex: event.candidate.sdpMLineIndex,
      usernameFragment: event.candidate.usernameFragment ?? null,
    });
  });

  connection.addEventListener("track", (event) => {
    const [stream] = event.streams;

    if (stream && connection === peerConnection) {
      remoteVideo.srcObject = stream;
    }
  });

  connection.addEventListener("connectionstatechange", () => {
    if (connection !== peerConnection) {
      return;
    }
    if (connection.connectionState === "failed") {
      setStatusMessage("Peer connection failed.");
    } else if (connection.connectionState === "disconnected") {
      setStatusMessage("Peer connection disconnected.");
    }
  });

  return connection;
}

const handleSignalingMessage = async (message: ServerMessage): Promise<void> => {
  if (message.type === "peer-left") {
    stopCamera();
    peerConnection = createPeerConnection(remotePreviewVideo);
    pendingIceCandidates.length = 0;
    canCreateOffer = false;
    isCreatingOffer = false;
    isDataChannelCreated = false;
    startCameraButton.disabled = false;
    setStatusMessage("Peer left. Start the camera again to reconnect.");
    return;
  }

  if (message.type === "hello") {
    canCreateOffer = message.peerCount >= 2;

    if (canCreateOffer && localCameraStream !== null) {
      await createOffer();
    }

    return;
  }

  if (message.type === "offer") {
    await handleOffer(message.sdp);
    return;
  }

  if (message.type === "answer") {
    await setRemoteDescription(peerConnection, { type: "answer", sdp: message.sdp });
    return;
  }

  if (message.type === "ice-candidate") {
    await handleIceCandidate(message);
    return;
  }

  if (message.type === "error") {
    setStatusMessage("Signaling message was rejected.");
  }
};

signalingSocket.addEventListener("open", () => {
  startCameraButton.disabled = false;
  sendSignalingMessage({ type: "hello" });
});

signalingSocket.addEventListener("error", () => {
  setStatusMessage("Signaling connection failed.");
});

signalingSocket.addEventListener("close", (event) => {
  stopCamera();
  startCameraButton.disabled = true;
  if (event.code === 1008) {
    window.location.reload();
    return;
  }
  setStatusMessage("Signaling connection closed.");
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

  const connection = peerConnection;
  void handleSignalingMessage(parsed).catch(() => {
    if (connection === peerConnection && connection.signalingState !== "closed") {
      setStatusMessage("Signaling failed.");
    }
  });
});
