# Project Status

**Status:** Active
**Last Updated:** 2026-12-24
**Owner:** Vörðr Project

## Releases

Latest published release: **[v0.3.0](https://github.com/teemulin/Vordr/releases/tag/v0.3.0)**
(Node.js 26 and dependency updates). Next planned release: **v0.4.0 Safe private
remote access**. Current main contains post-release dependency and CI maintenance
changes; it is not a new tagged release.

## Verified baseline

- Browser-local camera preview and two-peer WebRTC signaling; a single
  administrator identity with local command-line provisioning.
- SQLite storage, Argon2id password hashing, encrypted revocable sessions,
  login rate limiting, structured authentication audit events and HTTP security
  headers. Audit events are application logs, not a persistent audit database.
- Application is loopback-only; remote deployment and HTTPS proxy mode are not
  implemented. No supported remote/browser connection matrix yet.
- [Main CI](https://github.com/teemulin/Vordr/actions/runs/51614474257) at the
  reviewed baseline passed strict type checking, lint, production build, 10
  backend tests and 2 Chromium end-to-end tests. One E2E test covers anonymous
  access rejection; the other verifies actual fake-camera playback and teardown
  on session revocation.
- [CodeQL analysis](https://github.com/teemulin/Vordr/actions/runs/51614472885)
  completed on the same baseline. These automated checks do not prove physical
  camera or remote connectivity.

## Next steps

1. Preserve and extend regression evidence, then refactor the browser camera
   module without changing behavior.
2. Decide and implement a secure HTTPS reverse-proxy mode, with private
   Tailscale Serve as the first deployment candidate.
3. Test on a real camera device and separate viewer device; record safe failure
   and recovery behavior before releasing v0.4.0.

The [release roadmap](10-release-roadmap.md) defines milestones and the
[implementation backlog](14-implementation-backlog.md) defines tasks and
acceptance criteria. Keep local task specifications private; synchronize
public task status based on actual merged changes and verification.
