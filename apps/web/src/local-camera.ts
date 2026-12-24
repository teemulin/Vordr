interface LocalCamera {
  readonly getStream: () => MediaStream | null;
  readonly capture: (
    isCurrent: () => boolean,
    onCaptured: (stream: MediaStream) => void,
  ) => Promise<void>;
  readonly stop: () => void;
}

export function createLocalCamera(): LocalCamera {
  let localCameraStream: MediaStream | null = null;

  const capture = async (
    isCurrent: () => boolean,
    onCaptured: (stream: MediaStream) => void,
  ): Promise<void> => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (!isCurrent()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    localCameraStream = stream;
    // Publish and attach the stream synchronously after the lifetime check.
    onCaptured(stream);
  };

  const stop = (): void => {
    for (const track of localCameraStream?.getTracks() ?? []) {
      track.stop();
    }
    localCameraStream = null;
  };

  return { getStream: () => localCameraStream, capture, stop };
}
