import type { ClientMessage, ServerMessage } from "../../../src/protocol/websocket.js";

interface CameraPeer {
  readonly getConnection: () => RTCPeerConnection;
  readonly attachLocalVideoTracks: (stream: MediaStream) => void;
  readonly handleMessage: (message: ServerMessage, localCameraStream: MediaStream | null) => Promise<void>;
  readonly close: () => void;
  readonly reset: () => void;
}

export function createCameraPeer(
  sendSignalingMessage: (message: ClientMessage) => void,
  setRemotePreview: (stream: MediaStream) => void,
  setStatusMessage: (message: string) => void,
  onConnectionLoss: (state: "disconnected" | "failed") => void,
): CameraPeer {
  let peerConnection = createPeerConnection();
  const pendingIceCandidates: RTCIceCandidateInit[] = [];
  let canCreateOffer = false;
  let isCreatingOffer = false;
  let isDataChannelCreated = false;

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

  const handleOffer = async (sdp: string, localCameraStream: MediaStream | null): Promise<void> => {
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

  function createPeerConnection(): RTCPeerConnection {
    const connection = new RTCPeerConnection();
    connection.addEventListener("icecandidate", (event) => {
      if (event.candidate === null || connection !== peerConnection || connection.signalingState === "closed") {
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

      if (stream && connection === peerConnection && connection.signalingState !== "closed") {
        setRemotePreview(stream);
      }
    });

    connection.addEventListener("connectionstatechange", () => {
      if (connection !== peerConnection || connection.signalingState === "closed") {
        return;
      }
      if (connection.connectionState === "failed" || connection.connectionState === "disconnected") {
        onConnectionLoss(connection.connectionState);
      }
    });

    return connection;
  }

  const handleMessage = async (message: ServerMessage, localCameraStream: MediaStream | null): Promise<void> => {
    if (message.type === "hello") {
      canCreateOffer = message.peerCount >= 2;

      if (canCreateOffer && localCameraStream !== null) {
        await createOffer();
      }

      return;
    }

    if (message.type === "offer") {
      await handleOffer(message.sdp, localCameraStream);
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
  };

  const reset = (): void => {
    peerConnection = createPeerConnection();
    pendingIceCandidates.length = 0;
    canCreateOffer = false;
    isCreatingOffer = false;
    isDataChannelCreated = false;
  };

  return {
    getConnection: () => peerConnection,
    attachLocalVideoTracks,
    handleMessage,
    close: () => { peerConnection.close(); },
    reset,
  };
}
