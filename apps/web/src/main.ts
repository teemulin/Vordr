async function main(app: HTMLElement): Promise<void> {
  const response = await fetch("/api/auth/session");
  if (!response.ok) {
    throw new Error("Session check failed");
  }
  const session: unknown = await response.json();
  if (typeof session !== "object" || session === null ||
      !("authenticated" in session) || typeof session.authenticated !== "boolean") {
    throw new Error("Invalid session response");
  }
  if (session.authenticated) {
    await import("./camera.js");
    return;
  }

  app.innerHTML = `
    <main>
      <h1>Vordr</h1>
      <form>
        <label for="password">Administrator password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Sign in</button>
        <p role="status" aria-live="polite"></p>
      </form>
    </main>
  `;

  const form = app.querySelector("form");
  const password = app.querySelector("input");
  const button = app.querySelector("button");
  const status = app.querySelector('[role="status"]');
  if (!form || !password || !button || !status) {
    throw new Error("Missing sign-in form");
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = "";
    const body = JSON.stringify({ password: password.value });
    password.value = "";

    void fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }).then((result) => {
      if (result.ok) {
        window.location.reload();
      } else if (result.status === 401) {
        status.textContent = "Incorrect password.";
      } else if (result.status === 429) {
        status.textContent = "Too many attempts. Try again in a minute.";
      } else {
        throw new Error("Sign in failed");
      }
    }).catch(() => {
      status.textContent = "Unable to sign in. Try again.";
    }).finally(() => {
      button.disabled = false;
    });
  });
}

const app = document.querySelector<HTMLElement>("#app");
if (!app) {
  throw new Error("Missing #app container");
}

void main(app).catch(() => {
  app.textContent = "Unable to check your session. Reload to try again.";
});
