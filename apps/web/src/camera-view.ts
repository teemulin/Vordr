interface CameraView {
  readonly startCameraButton: HTMLButtonElement;
  readonly signOutButton: HTMLButtonElement;
  readonly setStatusMessage: (message: string) => void;
  readonly setLocalPreview: (stream: MediaStream | null) => void;
  readonly setRemotePreview: (stream: MediaStream | null) => void;
}

export function createCameraView(app: HTMLElement): CameraView {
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

  return {
    startCameraButton,
    signOutButton,
    setStatusMessage: (message) => { statusMessage.textContent = message; },
    setLocalPreview: (stream) => { localPreviewVideo.srcObject = stream; },
    setRemotePreview: (stream) => { remotePreviewVideo.srcObject = stream; },
  };
}
