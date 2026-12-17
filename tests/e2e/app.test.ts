import { test as base, expect, type Page } from "@playwright/test";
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
    await expect(idle.getByRole("status")).toHaveText("Signaling connection closed.");
    await idle.reload();
    await expect(idle.getByRole("status")).toHaveText("Signaling connection closed.");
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
