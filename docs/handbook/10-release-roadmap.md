# Release Roadmap

**Version:** 0.2
**Status:** Active
**Last Updated:** 2026-12-31
**Owner:** Vörðr Project

## Purpose

Deliver a small, secure, usable 1.0 rather than expand the feature set. This
roadmap defines release outcomes; the [1.0 implementation backlog](14-implementation-backlog.md)
defines ordered work and acceptance checks. The [project status](00-project-status.md)
records what is actually implemented and verified. Roadmap items are planned
until their acceptance checks have passed.

## Completed releases

| Release | Outcome |
| --- | --- |
| [v0.1.0](https://github.com/teemulin/Vordr/releases/tag/v0.1.0) | Foundation and walking skeleton: pnpm workspace, Fastify, browser camera preview, WebRTC signaling and initial tests. |
| [v0.2.0](https://github.com/teemulin/Vordr/releases/tag/v0.2.0) | Local administrator, SQLite, Argon2id, revocable sessions, audit events and security middleware. |
| [v0.3.0](https://github.com/teemulin/Vordr/releases/tag/v0.3.0) | Node.js 26 and dependency updates. Local-only baseline. |
| [v0.3.1](https://github.com/teemulin/Vordr/releases/tag/v0.3.1) | Security maintenance for the v0.3.0 baseline. |

## v0.4.0 — Safe private remote access

**v0.4.0-rc.1:** Evaluation-only prerelease candidate before the physical
04-E pilot. It does not satisfy the stable release exit gate or establish
remote/mobile compatibility.

**Goal:** A single operator can explicitly start a camera in a browser on one
device and view fresh video from another authorized device on a private HTTPS
network.

1. Establish regression coverage and refactor the browser camera module into
   focused UI, media lifecycle and WebRTC/signaling responsibilities. Preserve
   user-visible behavior and the existing session and protocol contracts.
2. Decide the HTTPS/reverse-proxy trust model in an ADR. Keep loopback as the
   default, require explicitly configured origins in remote mode, retain
   authentication and session revocation, and verify secure browser behavior.
3. Validate Tailscale Serve as the first private deployment path. Test real
   media and signaling independently on two devices, including a supported
   phone browser and a desktop browser. Document actual tested combinations
   and limitations.

**Exit gate:** A reproducible private deployment, successful two-device live
video test, permission and network-loss behavior that cannot misrepresent
stale video as live, session teardown, and passing automated security and
quality tests. No public application port and no automatic camera activation.

## v0.5.0 — Connectivity and reliability

**Goal:** Make the same single-camera use case predictable when network or
browser state changes.

- Define supported connection paths and a deliberate recovery policy for
  signaling loss, peer disconnect, expired sessions, interrupted media and
  denied camera permissions.
- Validate a second deployment option, Cloudflare Tunnel with access
  restricted to authorized users. HTTPS/WebSocket signaling and WebRTC media
  connectivity are separate acceptance checks. Evaluate ICE/STUN/TURN only
  where real network tests demonstrate a need; record privacy, operational
  and cost trade-offs. Do not promise universal NAT traversal.
- Keep provider-specific behavior outside the core camera and session logic.
  Do not remove authentication, open public ports or weaken origin checks to
  make a deployment work.

**Exit gate:** Automated disconnect and recovery cases, repeatable real-device
tests over supported network paths, clear failure states and documented
support matrix. If a second deployment path requires an unapproved paid
service or cannot meet the security requirements, record the limitation and
review scope before advertising support.

## v0.9.0 — Release candidate

**Goal:** Another developer or operator can install, configure, run, stop and
upgrade the supported MVP on a clean environment.

- Document prerequisites, first-run local account setup, secure private
  deployment, database persistence, backup/restore and rollback.
- Verify supported devices/browsers and platform packaging; evaluate a
  container-based deployment without changing the browser-owned media model.
- Complete security and privacy review, dependency audits, real-device
  acceptance and release readiness evidence.
- Resolve blocking defects; document known limitations. Ensure CI verifies
  the reviewed commit and release instructions remain accurate.

**Exit gate:** All release-blocking acceptance checks pass on the documented
support matrix; publish a release candidate for review before 1.0.

## v1.0.0 — Stable MVP

A supported, documented, unaided installation provides:

- One administrator identity, two authenticated browser peers: one explicit
  camera sender and one viewer. This is a one-operator/two-device model, not
  independent viewer accounts or multi-user authorization.
- Live browser-based preview and WebRTC streaming with a clearly indicated
  camera and connection state, and safe stop/sign-out behavior.
- Secure private remote access on verified supported deployment paths.
- Reproducible installation, testing, CI, security review and documentation.

All [backlog](14-implementation-backlog.md) release gates must pass, or a
reviewed scope change must explicitly remove a planned item. CI with fake media
on loopback is useful but cannot substitute for real-device remote acceptance.

## Beyond 1.0

Recording, snapshots, motion or AI-assisted detection, IP-camera integrations,
multiple cameras, separate users/roles, Home Assistant/HomeKit, plugin APIs and
native desktop applications remain possible future work. See
[chapter 11](11-beyond-version-1.0.md). They are not 1.0 blockers.

## Roadmap principles

- Keep the existing Node.js/TypeScript/Fastify/Vite/pnpm/SQLite structure.
  Make focused changes rather than regenerate the repository or add frameworks.
- Every release must remain safe, tested and documented; each PR must be
  reviewable independently. No automatic merge or direct push to the default
  branch.
- Plan before implementing; record architecture decisions and actual evidence.
  Revisit this roadmap when new evidence changes scope or order.
- No mandatory paid dependency or service for the MVP; evaluate alternatives
  and obtain explicit agreement before changing that constraint.
