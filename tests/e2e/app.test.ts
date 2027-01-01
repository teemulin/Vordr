import { test as base, expect, type Page, type WebSocket as PlaywrightWebSocket } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdministrator, initializeAdministratorTable } from "../../src/auth/administrator.js";
import { openDatabase } from "../../src/database/index.js";
import { buildServer } from "../../src/server/app.js";

const test = base.extend<{ administratorPassword: string }>({
  administratorPassword: async ({}, use) => {
    await use(randomUUID());
  },
  baseURL: async ({ administratorPassword }, use) => {
    const directory = mkdtempSync(join(tmpdir(), "vordr-browser-test-"));
    try {
      const databasePath = join(directory, "test.db");
      const database = openDatabase(databasePath);
      try {
        initializeAdministratorTable(database);
        await createAdministrator(database, administratorPassword);
      } finally {
        database.close();
      }

      const app = buildServer(databasePath);
      try {
        await use(await app.listen({ host: "127.0.0.1", port: 0 }));
      } finally {
        await app.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
});

async function signIn(page: Page, url: string, password: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel("Administrator password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Start Camera" })).toBeEnabled();
}

test("blocks anonymous camera access and signaling upgrades", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const responseHeaders = response?.headers();
  const policy = responseHeaders?.["content-security-policy"]?.split(";");
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("connect-src 'self'");
  expect(policy).toContain("font-src 'self'");
  expect(policy).toContain("img-src 'self'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain("upgrade-insecure-requests");
  expect(responseHeaders?.["x-content-type-options"]).toBe("nosniff");
  expect(responseHeaders?.["x-frame-options"]).toBe("DENY");
  expect(responseHeaders?.["referrer-policy"]).toBe("no-referrer");
  expect(responseHeaders?.["strict-transport-security"]).toBeUndefined();
  await expect(page.getByLabel("Administrator password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start Camera" })).toHaveCount(0);

  const opened = await page.evaluate(() => new Promise<boolean>((resolve) => {
    const socket = new WebSocket(new URL("/ws", window.location.href));
    socket.addEventListener("open", () => {
      socket.close();
      resolve(true);
    });
    socket.addEventListener("error", () => resolve(false));
  }));
  expect(opened).toBe(false);
});

test("streams to a signed-in viewer and tears down active media when the sender session is revoked", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }
  const viewer = await browser.newPage();
  let idle = await browser.newPage();
  try {
    await signIn(viewer, baseURL, administratorPassword);
    await signIn(sender, baseURL, administratorPassword);
    await sender.getByRole("button", { name: "Start Camera" }).click();

    const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
    await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
    const remoteVideo = viewer.getByRole("region", { name: "Remote preview" }).locator("video");
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => ({
      hasStream: video.srcObject !== null,
      rendering: video.videoWidth > 0,
      playing: video.currentTime > 0,
    }))).toEqual({ hasStream: true, rendering: true, playing: true });

    await idle.goto(baseURL);
    await idle.getByLabel("Administrator password").fill(administratorPassword);
    await idle.getByRole("button", { name: "Sign in" }).click();
    await expect(idle.getByRole("status")).toHaveText("Signaling connection closed. Reload to reconnect.");
    await idle.reload();
    await expect(idle.getByRole("status")).toHaveText("Signaling connection closed. Reload to reconnect.");
    await idle.close();
    const playbackTime = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
      .toBeGreaterThan(playbackTime);
    await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => (
      video.srcObject instanceof MediaStream && video.srcObject.getVideoTracks().some((track) => track.readyState === "live")
    ))).toBe(true);

    const [logout] = await Promise.all([
      sender.waitForResponse(`${baseURL}/api/auth/logout`),
      sender.evaluate(() => {
        void fetch("/api/auth/logout", { method: "POST" });
      }),
    ]);
    expect(logout.status()).toBe(204);
    await expect(sender.getByLabel("Administrator password")).toBeVisible();
    await expect.poll(() => remoteVideo.evaluate((video) => (
      video instanceof HTMLVideoElement && video.srcObject === null
    ))).toBe(true);

    idle = await browser.newPage();
    await signIn(idle, baseURL, administratorPassword);
    await idle.close();
    await viewer.getByRole("button", { name: "Sign out" }).click();
    await expect(viewer.getByLabel("Administrator password")).toBeVisible();
  } finally {
    await idle.close();
    await viewer.close();
  }
});

test("streams to a viewer who signs in after the camera is already running", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }
  await signIn(sender, baseURL, administratorPassword);
  await sender.getByRole("button", { name: "Start Camera" }).click();
  const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
  await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);

  const viewer = await browser.newPage();
  try {
    await signIn(viewer, baseURL, administratorPassword);
    const remoteVideo = viewer.getByRole("region", { name: "Remote preview" }).locator("video");
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => ({
      hasStream: video.srcObject !== null,
      rendering: video.videoWidth > 0,
      playing: video.currentTime > 0,
    }))).toEqual({ hasStream: true, rendering: true, playing: true });
    const playbackTime = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
      .toBeGreaterThan(playbackTime);
    expect(await viewer.getByRole("region", { name: "Camera preview" }).locator("video")
      .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
  } finally {
    await viewer.close();
  }
});

test("starts the camera only on request, reports denied permission and allows an explicit retry", async ({
  page, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }

  // The fake camera automatically grants permission. Inject one browser API
  // rejection, then use Chromium's real fake-media capture on the next click.
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) {
      return;
    }
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let requests = 0;
    Object.defineProperty(window, "__vordrCameraRequests", { get: () => requests });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      requests++;
      if (requests === 1) {
        throw new DOMException("Permission denied for test", "NotAllowedError");
      }
      return getUserMedia(constraints);
    };
  });

  await signIn(page, baseURL, administratorPassword);
  const localVideo = page.getByRole("region", { name: "Camera preview" }).locator("video");
  const start = page.getByRole("button", { name: "Start Camera" });
  const requests = (): Promise<number> => page.evaluate(() => (
    Reflect.get(window, "__vordrCameraRequests") as number
  ));

  expect(await requests()).toBe(0);
  expect(await localVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();

  await start.click();
  await expect(page.getByRole("status")).toHaveText("Camera permission was denied.");
  await expect(start).toBeEnabled();
  expect(await requests()).toBe(1);
  expect(await localVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();

  await start.click();
  await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => (
    video.videoWidth > 0 && video.srcObject instanceof MediaStream &&
    video.srcObject.getVideoTracks().some((track) => track.readyState === "live")
  ))).toBe(true);
  expect(await requests()).toBe(2);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Administrator password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start Camera" })).toHaveCount(0);
});

test("clears active media and stops the camera when the viewer leaves", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }

  const viewer = await browser.newPage();
  try {
    await signIn(viewer, baseURL, administratorPassword);
    await signIn(sender, baseURL, administratorPassword);
    await sender.getByRole("button", { name: "Start Camera" }).click();

    const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
    const remoteVideo = viewer.getByRole("region", { name: "Remote preview" }).locator("video");
    await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.videoWidth))
      .toBeGreaterThan(0);
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => (
      video.videoWidth > 0 && video.currentTime > 0
    ))).toBe(true);

    // Keep references to the original tracks so a cleared video element
    // cannot hide a still-running camera.
    const tracks = await localVideo.evaluateHandle((video: HTMLVideoElement) => (
      video.srcObject instanceof MediaStream ? video.srcObject.getVideoTracks() : []
    ));
    try {
      expect(await tracks.evaluate((videos) => videos.length)).toBeGreaterThan(0);
      expect(await tracks.evaluate((videos) => videos.every((track) => track.readyState === "live")))
        .toBe(true);

      await viewer.close();

      await expect(sender.getByRole("status")).toHaveText("Peer left. Start the camera again to reconnect.");
      await expect(sender.getByRole("button", { name: "Start Camera" })).toBeEnabled();
      await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.srcObject === null))
        .toBe(true);
      await expect.poll(() => tracks.evaluate((videos) => videos.every((track) => track.readyState === "ended")))
        .toBe(true);
      expect(await sender.getByRole("region", { name: "Remote preview" }).locator("video")
        .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    } finally {
      await tracks.dispose();
    }
  } finally {
    await viewer.close();
  }
});

async function observeHeartbeatIntervals(page: Page): Promise<void> {
  await page.evaluate(() => {
    const active = new Set<number>();
    const set = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    Reflect.set(window, "setInterval", (handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = set(handler, delay, ...args);
      if (delay === 30_000) active.add(id);
      return id;
    });
    Reflect.set(window, "clearInterval", (id?: number) => {
      if (id !== undefined) active.delete(id);
      clear(id);
    });
    Reflect.set(window, "__vordrHeartbeatIntervals", active);
  });
}

async function heartbeatIntervalCount(page: Page): Promise<number> {
  return page.evaluate(() => (Reflect.get(window, "__vordrHeartbeatIntervals") as Set<number>).size);
}

test("clears the browser heartbeat when the signaling socket closes normally", async ({ page, baseURL, administratorPassword }) => {
  if (!baseURL) throw new Error("Missing test server URL");
  await page.route("**/api/auth/session", async (route) => {
    await observeHeartbeatIntervals(page);
    await page.evaluate(() => {
      const BrowserSocket = window.WebSocket;
      window.WebSocket = class extends BrowserSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          Reflect.set(window, "__vordrTestSocket", this);
        }
      };
    });
    await route.continue();
  });
  await signIn(page, baseURL, administratorPassword);
  expect(await heartbeatIntervalCount(page)).toBe(1);
  await page.evaluate(() => (Reflect.get(window, "__vordrTestSocket") as WebSocket).close(1000));
  await expect(page.getByRole("status")).toHaveText("Signaling connection closed. Reload to reconnect.");
  expect(await heartbeatIntervalCount(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Start Camera" })).toBeDisabled();
});

test("stops a lone camera when signaling replies stop without a close event", async ({ page, baseURL, administratorPassword }) => {
  if (!baseURL) throw new Error("Missing test server URL");
  let receivedPongs = 0;
  const heldPongs: Array<() => void> = [];
  await page.clock.install();
  await page.routeWebSocket("**/ws", (route) => {
    const server = route.connectToServer();
    server.onMessage((message) => {
      if (typeof message === "string" && JSON.parse(message).type === "pong") {
        receivedPongs++;
        if (receivedPongs === 1) heldPongs.push(() => route.send(message));
        return;
      }
      route.send(message);
    });
  });
  // Install after Playwright's routing shim, before the authenticated app opens signaling.
  await page.route("**/api/auth/session", async (route) => {
    await observeHeartbeatIntervals(page);
    await page.evaluate(() => {
      const BrowserSocket = window.WebSocket;
      let handledPongs = 0;
      Reflect.set(window, "__vordrHandledPongs", handledPongs);
      window.WebSocket = class extends BrowserSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          // Simulate a transport failure whose close notification never arrives.
          this.addEventListener("close", (event) => event.stopImmediatePropagation());
          // The app registers its message handler synchronously before open.
          // Observe pong delivery after that handler, not when the proxy sends it.
          this.addEventListener("open", () => {
            this.addEventListener("message", (event) => {
              if (typeof event.data === "string" && JSON.parse(event.data).type === "pong") {
                Reflect.set(window, "__vordrHandledPongs", ++handledPongs);
              }
            });
          });
        }
      };
    });
    await route.continue();
  });
  const signalingConnection = page.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
  await signIn(page, baseURL, administratorPassword);
  const signalingSocket = await signalingConnection;
  expect(signalingSocket.isClosed()).toBe(false);
  expect(await heartbeatIntervalCount(page)).toBe(1);
  await page.getByRole("button", { name: "Start Camera" }).click();
  const preview = page.getByRole("region", { name: "Camera preview" }).locator("video");
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.srcObject instanceof MediaStream)).toBe(true);
  const tracks = await preview.evaluateHandle((video: HTMLVideoElement) =>
    video.srcObject instanceof MediaStream ? video.srcObject.getTracks() : []);
  try {
    expect(await tracks.evaluate((tracks) => tracks.length)).toBeGreaterThan(0);
    expect(await tracks.evaluate((tracks) => tracks.every((track) => track.readyState === "live"))).toBe(true);
    await page.clock.fastForward(30_000);
    await expect.poll(() => heldPongs.length).toBe(1);
    expect(await page.evaluate(() => Reflect.get(window, "__vordrHandledPongs"))).toBe(0);
    const deliverPong = heldPongs.shift();
    if (!deliverPong) throw new Error("Missing first pong");
    deliverPong();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "__vordrHandledPongs"))).toBe(1);
    expect(await tracks.evaluate((tracks) => tracks.every((track) => track.readyState === "live"))).toBe(true);
    await page.clock.fastForward(30_000);
    await expect.poll(() => receivedPongs).toBe(2);
    expect(await page.evaluate(() => Reflect.get(window, "__vordrHandledPongs"))).toBe(1);
    expect(await tracks.evaluate((tracks) => tracks.every((track) => track.readyState === "live"))).toBe(true);
    expect(signalingSocket.isClosed()).toBe(false);
    await page.clock.fastForward(30_000);
    await expect(page.getByRole("status")).toHaveText("Signaling connection timed out. Reload to reconnect.");
    await expect.poll(() => signalingSocket.isClosed()).toBe(true);
    expect(await heartbeatIntervalCount(page)).toBe(0);
    await expect.poll(() => tracks.evaluate((tracks) => tracks.every((track) => track.readyState === "ended"))).toBe(true);
    expect(await preview.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    await expect(page.getByRole("button", { name: "Start Camera" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();
    await page.clock.fastForward(60_000);
    expect(receivedPongs).toBe(2);
    expect(await preview.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
  } finally { await tracks.dispose(); }
});

interface PendingCapture {
  tracks: MediaStreamTrack[];
  release: (() => void) | null;
}

async function observeClosingSocket(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const BrowserSocket = window.WebSocket;
    window.WebSocket = class extends BrowserSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        Reflect.set(window, "__vordrTestSocket", this);
        // Suppress the application's close notification so close-event cleanup
        // cannot hide media started or published while signaling is closing.
        this.addEventListener("close", (event) => event.stopImmediatePropagation());
      }
    };
    const BrowserPeer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends BrowserPeer {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        Reflect.set(window, "__vordrTestPeer", this);
      }
    };
  });
}

test("does not request new camera capture while signaling is closing", async ({ page, baseURL, administratorPassword }) => {
  if (!baseURL) throw new Error("Missing test server URL");
  await observeClosingSocket(page);
  await signIn(page, baseURL, administratorPassword);
  const start = page.getByRole("button", { name: "Start Camera" });
  const observation = await start.evaluate((button: HTMLButtonElement) => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let requests = 0;
    navigator.mediaDevices.getUserMedia = (constraints) => {
      requests++;
      return getUserMedia(constraints);
    };
    const socket = Reflect.get(window, "__vordrTestSocket") as WebSocket;
    socket.close(1000);
    const closing = socket.readyState === WebSocket.CLOSING;
    // Click in the same JavaScript turn as close(), before a close event.
    button.click();
    return { closing, requests };
  });
  expect(observation).toEqual({ closing: true, requests: 0 });
  await expect(start).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Signaling connection closed. Reload to reconnect.");
  expect(await page.getByRole("region", { name: "Camera preview" }).locator("video")
    .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
});

test("discards a pending camera capture when signaling starts closing", async ({ page, baseURL, administratorPassword }) => {
  if (!baseURL) throw new Error("Missing test server URL");
  await observeClosingSocket(page);
  await signIn(page, baseURL, administratorPassword);
  await page.evaluate(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const capture: PendingCapture = { tracks: [], release: null };
    Reflect.set(window, "__vordrPendingCapture", capture);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      capture.tracks = stream.getTracks();
      await new Promise<void>((resolve) => { capture.release = resolve; });
      return stream;
    };
    const peer = Reflect.get(window, "__vordrTestPeer") as RTCPeerConnection;
    const addTrack = peer.addTrack.bind(peer);
    let attachments = 0;
    Object.defineProperty(window, "__vordrTrackAttachments", { get: () => attachments });
    peer.addTrack = (track, ...streams) => {
      attachments++;
      return addTrack(track, ...streams);
    };
    const video = document.querySelector<HTMLVideoElement>('section[aria-label="Camera preview"] video');
    const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "srcObject");
    if (!video || !source?.get || !source.set) throw new Error("Missing video source property");
    let publications = 0;
    Object.defineProperty(window, "__vordrPreviewPublications", { get: () => publications });
    Object.defineProperty(video, "srcObject", {
      get: () => source.get?.call(video),
      set: (stream: MediaProvider | null) => {
        if (stream !== null) publications++;
        source.set?.call(video, stream);
      },
    });
  });
  const start = page.getByRole("button", { name: "Start Camera" });
  await start.click();
  await expect.poll(() => page.evaluate(() => {
    const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
    return capture.release !== null && capture.tracks.length > 0 &&
      capture.tracks.every((track) => track.readyState === "live");
  })).toBe(true);
  const closing = await page.evaluate(() => {
    const socket = Reflect.get(window, "__vordrTestSocket") as WebSocket;
    const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
    if (capture.release === null) throw new Error("Missing pending capture");
    socket.close(1000);
    const closing = socket.readyState === WebSocket.CLOSING;
    // Resolve the capture while close notification is still suppressed.
    capture.release();
    capture.release = null;
    return closing;
  });
  expect(closing).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
    return capture.tracks.length > 0 && capture.tracks.every((track) => track.readyState === "ended");
  })).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, "__vordrTrackAttachments"))).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "__vordrPreviewPublications"))).toBe(0);
  expect(await page.getByRole("region", { name: "Camera preview" }).locator("video")
    .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
  await expect(start).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Signaling connection closed. Reload to reconnect.");
});

test("stops a delayed camera capture that resolves after its peer has left", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }

  const viewer = await browser.newPage();
  try {
    await signIn(viewer, baseURL, administratorPassword);
    await signIn(sender, baseURL, administratorPassword);
    // Acquire actual fake-media tracks, but hold the API result until the
    // peer disconnects. No production code or signaling messages are mocked.
    await sender.evaluate(() => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const capture: PendingCapture = { tracks: [], release: null };
      Object.defineProperty(window, "__vordrPendingCapture", { value: capture });
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await getUserMedia(constraints);
        capture.tracks = stream.getTracks();
        await new Promise<void>((resolve) => {
          capture.release = resolve;
        });
        return stream;
      };
    });

    await sender.getByRole("button", { name: "Start Camera" }).click();
    await expect.poll(() => sender.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      return capture.release !== null && capture.tracks.length > 0 &&
        capture.tracks.every((track) => track.readyState === "live");
    })).toBe(true);

    await viewer.close();
    await expect(sender.getByRole("status")).toHaveText("Peer left. Start the camera again to reconnect.");
    await expect(sender.getByRole("button", { name: "Start Camera" })).toBeEnabled();

    await sender.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      if (capture.release === null) {
        throw new Error("Missing pending capture");
      }
      capture.release();
      capture.release = null;
    });

    const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
    await expect.poll(() => sender.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      return capture.tracks.length > 0 && capture.tracks.every((track) => track.readyState === "ended");
    })).toBe(true);
    expect(await localVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    await expect(sender.getByRole("button", { name: "Start Camera" })).toBeEnabled();
  } finally {
    await viewer.close();
  }
});

test("stops a delayed viewer capture that resolves after peer failure", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) throw new Error("Missing test server URL");
  const viewer = await browser.newPage();
  try {
    await viewer.addInitScript(() => {
      const BrowserPeer = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends BrowserPeer {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          Object.defineProperty(window, "__vordrTestPeer", { value: this, configurable: true });
        }
      };
    });
    await signIn(viewer, baseURL, administratorPassword);
    await signIn(sender, baseURL, administratorPassword);
    await sender.getByRole("button", { name: "Start Camera" }).click();
    const remoteVideo = viewer.getByRole("region", { name: "Remote preview" }).locator("video");
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);
    await viewer.evaluate(() => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const capture: PendingCapture = { tracks: [], release: null };
      Object.defineProperty(window, "__vordrPendingCapture", { value: capture });
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await getUserMedia(constraints);
        capture.tracks = stream.getTracks();
        await new Promise<void>((resolve) => { capture.release = resolve; });
        return stream;
      };
    });
    await viewer.getByRole("button", { name: "Start Camera" }).click();
    await expect.poll(() => viewer.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      return capture.release !== null && capture.tracks.length > 0 &&
        capture.tracks.every((track) => track.readyState === "live");
    })).toBe(true);
    await viewer.evaluate(() => {
      const connection = Reflect.get(window, "__vordrTestPeer") as RTCPeerConnection;
      Object.defineProperty(connection, "connectionState", { value: "failed", configurable: true });
      connection.dispatchEvent(new Event("connectionstatechange"));
    });
    await expect(viewer.getByRole("status")).toHaveText("Peer connection failed. Reload to reconnect.");
    const localVideo = viewer.getByRole("region", { name: "Camera preview" }).locator("video");
    expect(await localVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    await viewer.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      if (capture.release === null) throw new Error("Missing pending capture");
      capture.release();
      capture.release = null;
    });
    await expect.poll(() => viewer.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      return capture.tracks.length > 0 && capture.tracks.every((track) => track.readyState === "ended");
    })).toBe(true);
    expect(await localVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    expect(await remoteVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
    await expect(viewer.getByRole("button", { name: "Start Camera" })).toBeDisabled();
  } finally { await viewer.close(); }
});

test("does not replace a new active camera with a late result from a departed peer", async ({
  browser, page: sender, baseURL, administratorPassword,
}) => {
  if (!baseURL) {
    throw new Error("Missing test server URL");
  }

  const viewer = await browser.newPage();
  const replacementViewer = await browser.newPage();
  try {
    await signIn(viewer, baseURL, administratorPassword);
    await signIn(sender, baseURL, administratorPassword);
    await sender.evaluate(() => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const capture: PendingCapture = { tracks: [], release: null };
      Object.defineProperty(window, "__vordrPendingCapture", { value: capture });
      let isFirstCapture = true;
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const shouldDelay = isFirstCapture;
        isFirstCapture = false;
        const stream = await getUserMedia(constraints);
        if (shouldDelay) {
          capture.tracks = stream.getTracks();
          await new Promise<void>((resolve) => {
            capture.release = resolve;
          });
        }
        return stream;
      };
    });

    const start = sender.getByRole("button", { name: "Start Camera" });
    await start.click();
    await expect.poll(() => sender.evaluate(() => {
      const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
      return capture.release !== null && capture.tracks.length > 0 &&
        capture.tracks.every((track) => track.readyState === "live");
    })).toBe(true);

    await viewer.close();
    await expect(sender.getByRole("status")).toHaveText("Peer left. Start the camera again to reconnect.");
    await expect(start).toBeEnabled();

    await signIn(replacementViewer, baseURL, administratorPassword);
    await start.click();
    const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
    const remoteVideo = replacementViewer.getByRole("region", { name: "Remote preview" }).locator("video");
    await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.videoWidth))
      .toBeGreaterThan(0);
    await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
      .toBeGreaterThan(0);

    const activeStream = await localVideo.evaluateHandle((video: HTMLVideoElement) => video.srcObject);
    try {
      await sender.evaluate(() => {
        const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
        if (capture.release === null) {
          throw new Error("Missing pending capture");
        }
        capture.release();
        capture.release = null;
      });

      await expect.poll(() => sender.evaluate(() => {
        const capture = Reflect.get(window, "__vordrPendingCapture") as PendingCapture;
        return capture.tracks.length > 0 && capture.tracks.every((track) => track.readyState === "ended");
      })).toBe(true);
      expect(await localVideo.evaluate((video: HTMLVideoElement, stream) => (
        video.srcObject === stream && stream instanceof MediaStream &&
        stream.getVideoTracks().some((track) => track.readyState === "live")
      ), activeStream)).toBe(true);

      const playbackTime = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
      await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
        .toBeGreaterThan(playbackTime);
    } finally {
      await activeStream.dispose();
    }
  } finally {
    await viewer.close();
    await replacementViewer.close();
  }
});

async function observePeerConnection(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const BrowserPeer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends BrowserPeer {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        Object.defineProperty(window, "__vordrTestPeer", { value: this, configurable: true });
      }
    };
  });
}

async function reloadDisconnectedPeers(
  peers: ReadonlyArray<{ page: Page; socket: PlaywrightWebSocket }>,
): Promise<void> {
  const reusableStatus = "Peer left. Start the camera again to reconnect.";
  const pagesNeedingReload = await Promise.all(peers.map(async ({ page, socket }) => {
    const status = page.getByRole("status");
    // A peer may hear peer-left first, or detect its own connection loss
    // and close signaling before peer-left arrives.
    await expect(status).toHaveText(
      /^(Peer left\. Start the camera again to reconnect\.|Peer connection (disconnected|failed)\. Reload to reconnect\.)$/,
    );
    if (await status.textContent() === reusableStatus) {
      expect(socket.isClosed()).toBe(false);
      return null;
    }
    await expect.poll(() => socket.isClosed()).toBe(true);
    return page;
  }));

  for (const page of pagesNeedingReload) {
    if (page === null) continue;
    const connection = page.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
    await page.reload();
    await expect(page.getByRole("button", { name: "Start Camera" })).toBeEnabled();
    expect((await connection).isClosed()).toBe(false);
  }
}

for (const bothDetectLoss of [false, true]) {
  const name = bothDetectLoss ? "both detect peer loss before peer-left" : "one receives peer-left";
  test(`reconnects browsers when ${name}`, async ({
    browser, page: sender, baseURL, administratorPassword,
  }) => {
    if (!baseURL) throw new Error("Missing test server URL");
    const viewer = await browser.newPage();
    try {
      await observePeerConnection(sender);
      await observePeerConnection(viewer);
      await viewer.addInitScript(() => {
        const BrowserSocket = window.WebSocket;
        window.WebSocket = class extends BrowserSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            // Delay the application's peer-left handling until the viewer detects loss.
            this.addEventListener("message", (event) => {
              if (Reflect.get(window, "__vordrHoldPeerLeft") === true &&
                typeof event.data === "string" && JSON.parse(event.data).type === "peer-left") {
                Reflect.set(window, "__vordrHeldPeerLeft", true);
                event.stopImmediatePropagation();
              }
            });
          }
        };
      });
      const viewerConnection = viewer.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
      await signIn(viewer, baseURL, administratorPassword);
      const viewerSocket = await viewerConnection;
      const senderConnection = sender.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
      await signIn(sender, baseURL, administratorPassword);
      const senderSocket = await senderConnection;
      const failPeer = (page: Page): Promise<void> => page.evaluate(() => {
        const peer = Reflect.get(window, "__vordrTestPeer") as RTCPeerConnection;
        Object.defineProperty(peer, "connectionState", { value: "failed", configurable: true });
        peer.dispatchEvent(new Event("connectionstatechange"));
      });

      if (bothDetectLoss) {
        await viewer.evaluate(() => Reflect.set(window, "__vordrHoldPeerLeft", true));
      }
      await failPeer(sender);
      await expect(sender.getByRole("status")).toHaveText("Peer connection failed. Reload to reconnect.");
      await expect(sender.getByRole("button", { name: "Start Camera" })).toBeDisabled();
      await expect.poll(() => senderSocket.isClosed()).toBe(true);
      if (bothDetectLoss) {
        await expect.poll(() => viewer.evaluate(() => Reflect.get(window, "__vordrHeldPeerLeft"))).toBe(true);
        await failPeer(viewer);
        await expect(viewer.getByRole("status")).toHaveText("Peer connection failed. Reload to reconnect.");
        await expect(viewer.getByRole("button", { name: "Start Camera" })).toBeDisabled();
        await expect.poll(() => viewerSocket.isClosed()).toBe(true);
      } else {
        await expect(viewer.getByRole("status")).toHaveText("Peer left. Start the camera again to reconnect.");
        expect(viewerSocket.isClosed()).toBe(false);
      }
      await reloadDisconnectedPeers([
        { page: sender, socket: senderSocket }, { page: viewer, socket: viewerSocket },
      ]);
      expect(viewerSocket.isClosed()).toBe(bothDetectLoss);
      for (const page of [sender, viewer]) {
        await expect(page.getByRole("button", { name: "Start Camera" })).toBeEnabled();
        expect(await page.getByRole("region", { name: "Camera preview" }).locator("video")
          .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
      }
      await sender.getByRole("button", { name: "Start Camera" }).click();
      await expect.poll(() => sender.getByRole("region", { name: "Camera preview" }).locator("video")
        .evaluate((video: HTMLVideoElement) => video.srcObject instanceof MediaStream &&
          video.srcObject.getVideoTracks().some((track) => track.readyState === "live"))).toBe(true);
    } finally { await viewer.close(); }
  });
}

for (const scenario of [
  { side: "sender", state: "disconnected" },
  { side: "viewer", state: "failed" },
] as const) {
  test(`stops active media after the ${scenario.side} peer becomes ${scenario.state}`, async ({
    browser, page: sender, baseURL, administratorPassword,
  }) => {
    if (!baseURL) {
      throw new Error("Missing test server URL");
    }

    const viewer = await browser.newPage();
    const interruptedPage = scenario.side === "sender" ? sender : viewer;
    try {
      for (const page of [sender, viewer]) {
        await page.addInitScript(() => {
          const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = (constraints) => {
            const count = Number(sessionStorage.getItem("vordr-test-capture-requests") ?? "0");
            sessionStorage.setItem("vordr-test-capture-requests", String(count + 1));
            return capture(constraints);
          };
        });
      }
      const captureRequests = (page: Page): Promise<number> => page.evaluate(() =>
        Number(sessionStorage.getItem("vordr-test-capture-requests") ?? "0"));
      // Capture the real browser peer and inject only its state-change
      // notification after establishing an actual fake-media stream.
      await observePeerConnection(interruptedPage);
      const viewerConnection = viewer.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
      await signIn(viewer, baseURL, administratorPassword);
      const viewerSocket = await viewerConnection;
      const senderConnection = sender.waitForEvent("websocket", (socket) => socket.url().endsWith("/ws"));
      await signIn(sender, baseURL, administratorPassword);
      const senderSocket = await senderConnection;
      expect(await captureRequests(sender)).toBe(0);
      expect(await captureRequests(viewer)).toBe(0);
      await sender.getByRole("button", { name: "Start Camera" }).click();
      const localVideo = sender.getByRole("region", { name: "Camera preview" }).locator("video");
      const remoteVideo = viewer.getByRole("region", { name: "Remote preview" }).locator("video");
      await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
        .toBeGreaterThan(0);
      expect(await captureRequests(sender)).toBe(1);
      expect(await captureRequests(viewer)).toBe(0);
      const tracks = await localVideo.evaluateHandle((video: HTMLVideoElement) => (
        video.srcObject instanceof MediaStream ? video.srcObject.getVideoTracks() : []
      ));
      try {
        expect(await tracks.evaluate((videos) => videos.length > 0 && videos.every((track) => track.readyState === "live")))
          .toBe(true);
        await interruptedPage.evaluate((state) => {
          const connection = Reflect.get(window, "__vordrTestPeer") as RTCPeerConnection;
          const video = document.querySelector<HTMLVideoElement>('section[aria-label="Remote preview"] video');
          Object.defineProperty(window, "__vordrTestRemoteStream", { value: video?.srcObject });
          Object.defineProperty(connection, "connectionState", { value: state, configurable: true });
          connection.dispatchEvent(new Event("connectionstatechange"));
        }, scenario.state);

        // The signaling peer must also be informed so the other browser stops.
        await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.srcObject === null)).toBe(true);
        await expect.poll(() => localVideo.evaluate((video: HTMLVideoElement) => video.srcObject === null)).toBe(true);
        await expect.poll(() => tracks.evaluate((videos) => videos.every((track) => track.readyState === "ended"))).toBe(true);
        await expect(interruptedPage.getByRole("status")).toHaveText(`Peer connection ${scenario.state}. Reload to reconnect.`);
        await expect(interruptedPage.getByRole("button", { name: "Start Camera" })).toBeDisabled();
        await expect(interruptedPage.getByRole("button", { name: "Sign out" })).toBeEnabled();

        if (scenario.side === "viewer") {
          // A queued track notification must not restore the already-cleared preview.
          await interruptedPage.evaluate(() => {
            const connection = Reflect.get(window, "__vordrTestPeer") as RTCPeerConnection;
            const stream = Reflect.get(window, "__vordrTestRemoteStream") as MediaStream;
            if (!(stream instanceof MediaStream)) {
              throw new Error("Missing original remote stream");
            }
            connection.dispatchEvent(Object.assign(new Event("track"), { streams: [stream] }));
          });
          expect(await remoteVideo.evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
        }

        // Explicit reload reconnects signaling, but must never start a camera.
        await reloadDisconnectedPeers([
          { page: sender, socket: senderSocket }, { page: viewer, socket: viewerSocket },
        ]);
        for (const page of [sender, viewer]) {
          await expect(page.getByRole("button", { name: "Start Camera" })).toBeEnabled();
          expect(await page.getByRole("region", { name: "Camera preview" }).locator("video")
            .evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
        }
        expect(await captureRequests(sender)).toBe(1);
        expect(await captureRequests(viewer)).toBe(0);
        await sender.getByRole("button", { name: "Start Camera" }).click();
        await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) =>
          video.srcObject instanceof MediaStream && video.getVideoPlaybackQuality().totalVideoFrames > 0)).toBe(true);
        const recoveredFrames = await remoteVideo.evaluate((video: HTMLVideoElement) =>
          video.getVideoPlaybackQuality().totalVideoFrames);
        await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) =>
          video.getVideoPlaybackQuality().totalVideoFrames)).toBeGreaterThan(recoveredFrames);
        expect(await captureRequests(sender)).toBe(2);
        expect(await captureRequests(viewer)).toBe(0);
      } finally {
        await tracks.dispose();
      }
    } finally {
      await viewer.close();
    }
  });
}
