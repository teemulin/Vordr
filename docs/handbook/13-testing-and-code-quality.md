# Testing and Code Quality

**Version:** 0.1
**Status:** Active
**Last Updated:** 2026-12-24
**Owner:** Vörðr Project

---

## Purpose

This document describes the automated testing and code quality infrastructure for the Vörðr project.

It provides guidance on running tests locally, understanding the test structure, and executing quality checks as part of the development workflow.

---

## Quick Start

### Run All Quality Checks

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

### Run Individual Quality Checks

**Type checking:**
```bash
pnpm typecheck
```

**Linting:**
```bash
pnpm lint
```

**Building:**
```bash
pnpm build
```

**All tests:**
```bash
pnpm test
```

**Backend unit and integration tests:**
```bash
pnpm test:unit
```

**Browser end-to-end tests:**
```bash
pnpm build && pnpm test:e2e
```

**Watch mode (automatic re-run on file changes):**
```bash
pnpm test:watch
```

**Test UI dashboard:**
```bash
pnpm test:ui
```

---

## Test Structure

Tests are organized by type in the `tests/` directory.

### Backend Tests

Location: `tests/backend/`

Backend tests exercise the Fastify application directly using Vitest.

Backend tests verify:
- HTTP endpoints
- API responses
- Server initialization
- Request/response handling

Backend tests use `buildServer(":memory:")` to run without a server process or the developer's SQLite database. Close each application after the test.

Example test:

```typescript
import { describe, it, expect } from "vitest";
import { buildServer } from "../../src/server/app.js";

describe("Fastify Server", () => {
  it("should respond to health check endpoint", async () => {
    const app = buildServer(":memory:");
    try {
      const response = await app.inject({
          method: "GET",
          url: "/health",
      });
      expect(response.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
```

### HTTPS proxy integration tests

The 04-D tests exercise configuration and metadata validation, including
duplicate raw headers on a real TCP listener, and an isolated HTTPS/WSS
reverse-proxy fixture. Install OpenSSL for the backend test suite: the
fixture generates an ephemeral CA and server certificate in a temporary
directory, trusts the CA only in test clients, and binds both servers to
IPv4 loopback on ephemeral ports. No global trust-store change, certificate
bypass, real provider account, network exposure or camera permission is
needed. The WebSocket client and its typings are test-only dependencies;
the client uses the same ws version already present in the server lockfile.

The fixture verifies TLS, authenticated WSS, denial of anonymous/foreign
origins, capacity, revocation and expiry, header policies and log privacy.
Verify the security headers on both successful and rejected HTTPS/WSS
responses, including an invalid Origin, wrong authority and unknown routes.
Register Helmet's hooks before admission rejects a request, while still
running admission before authentication. An early onRequest rejection
otherwise skips later security-header hooks.
It also verifies that rejected/closed upgrade sockets are released; an
early request hook can otherwise reject before the WebSocket plugin marks
the request as upgraded. A direct raw TCP upgrade regression deliberately
keeps the client's writable half open, expects the rejection and backend FIN,
then checks that no backend connection remains before performing test cleanup.
This distinguishes server-side teardown from a proxy or client closing the
socket first. The original loopback Chromium media regressions
remain unchanged. Real provider behavior, a remote browser's actual
media path and physical device compatibility are still 04-E gates.

### Browser End-to-End Tests

Location: `tests/e2e/`

End-to-end tests use Playwright to launch a browser and start a separate Vörðr application per test, with a temporary SQLite database and an ephemeral loopback port. Chromium uses a fake camera to test WebRTC without hardware. Build first so the application can serve the frontend.

End-to-end tests verify:
- Application startup
- Page rendering
- UI interactions
- Browser functionality

Camera lifecycle characterization (04-A) verifies explicit camera start,
permission denial and retry, actual fake-camera playback, a viewer leaving,
session revocation and cleanup of a delayed capture result. The denial and
delayed-result tests control only the browser media API boundary; they do not
replace application signaling, session code or the real Chromium fake-media
stream. Retain the original media track references when asserting teardown:
clearing a video element alone does not prove a camera stopped. These tests
run on loopback in desktop Chromium. The 04-B regression also starts a fresh
stream with a replacement viewer before an older capture resolves; the old
tracks must end while the new local stream and remote playback continue.
Physical camera, mobile browser and
remote HTTPS deployment acceptance remain separate work.

Example test:

```typescript
import { test, expect } from "@playwright/test";

test("should load the application", async ({ page }) => {
  await page.goto("/");
  const content = await page.textContent("body");
  expect(content).toBeTruthy();
});
```

---

## Testing Infrastructure

### Vitest

Backend testing uses Vitest.

Configuration: `vitest.config.ts`

Features:
- ES modules support
- TypeScript support
- Fast test execution
- Watch mode for development

### Playwright

Browser end-to-end testing uses Playwright.

Configuration: `playwright.config.ts`

Features:
- Chromium automation
- Automatic application startup
- Browser interaction testing
- HTML reports

**Browser Installation:**

Playwright requires the full Chromium browser. Install it with:

```bash
pnpm exec playwright install chromium
```

---

## Static Code Analysis

### ESLint

Static code analysis uses ESLint for:
- TypeScript type safety violations
- Common code quality issues
- Consistency checks

Configuration: `eslint.config.js`

The ESLint configuration is based on:
- JavaScript recommended rules
- TypeScript recommended and strict rules
- Project-specific customizations

Run ESLint:

```bash
pnpm lint
```

---

## Development Quality Workflow

The recommended development workflow is:

1. **Implement** - Write the feature or fix
2. **Test** - Add or update tests
3. **Lint** - Run ESLint to check code quality
4. **Type Check** - Run TypeScript type checker
5. **Build** - Ensure the project builds
6. **Review** - Review the changes before committing

Example:

```bash
# Implement feature
# ... add/modify code ...

# Run tests
pnpm test

# Run linter
pnpm lint

# Type check
pnpm typecheck

# Build
pnpm build

# If all pass, commit and push
```

---

## CI/CD Compatibility

The GitHub Actions workflow `.github/workflows/ci.yml` runs for pull requests
and pushes to `main`. It installs dependencies from the lockfile, type-checks
source and tests, runs ESLint and the production build, and executes the
backend and browser tests. On failure it uploads the Playwright HTML report
when one exists, retaining it for seven days.

In CI:
- Tests run in non-interactive mode
- Results are deterministic
- No GUI or desktop display is required
- Browser tests use Chromium headless mode
- Test processes terminate cleanly

---

## Creating New Tests

### Adding a Backend Test

1. Create a new test file in `tests/backend/`
2. Use the `.test.ts` extension
3. Import Vitest functions and the module to test
4. Write test cases

```typescript
import { describe, it, expect } from "vitest";
import { buildServer } from "../../src/server/app.js";

describe("Feature Name", () => {
  it("should behave correctly", async () => {
    const app = buildServer();
    // Test implementation
    expect(result).toEqual(expected);
  });
});
```

### Adding an End-to-End Test

1. Create a new test file in `tests/e2e/`
2. Use the `.test.ts` extension
3. Import Playwright test functions
4. Write test cases

```typescript
import { test, expect } from "@playwright/test";

test("Feature Name", async ({ page }) => {
  await page.goto("/");
  // Test implementation
  await expect(page.locator("selector")).toBeVisible();
});
```

---

## Testing Best Practices

- **Test real behavior** - Test the actual application code, not mock implementations
- **Keep tests focused** - One test should verify one behavior
- **Use clear names** - Test names should describe what is being tested
- **Avoid external dependencies** - Tests must not require external services or hardware
- **Deterministic results** - Tests should produce consistent results every time
- **Fast execution** - Tests should run quickly to enable frequent feedback

---

## Troubleshooting

### Tests Fail to Run

Ensure all dependencies are installed:

```bash
pnpm install
```

### Playwright Browser Not Found

Install browser binaries:

```bash
pnpm exec playwright install
```

### ESLint Parsing Errors

Ensure TypeScript is properly configured:

```bash
pnpm typecheck
```

### Type Checking Failures

Update to the latest TypeScript:

```bash
pnpm update typescript
```

---

## Further Reading

- [Vitest Documentation](https://vitest.dev/)
- [Playwright Documentation](https://playwright.dev/)
- [ESLint Documentation](https://eslint.org/)
- [TypeScript Handbook](https://www.typescriptlang.org/docs/)
