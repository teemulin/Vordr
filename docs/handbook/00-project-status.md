# Project Status

**Status:** Active
**Last Updated:** 2026-12-24
**Owner:** Vörðr Project

## Releases

Latest published release: **[v0.3.0](https://github.com/teemulin/Vordr/releases/tag/v0.3.0)**
(Node.js 26 and dependency updates). Next planned release: **v0.4.0 Safe private
remote access**. Current main contains post-release dependency and CI maintenance
changes and the camera lifecycle refactor; it is not a new tagged release.

## Verified baseline

- Browser-local camera preview and two-peer WebRTC signaling; a single
  administrator identity with local command-line provisioning.
- SQLite storage, Argon2id password hashing, encrypted revocable sessions,
  login rate limiting, structured authentication audit events and HTTP security
  headers. Audit events are application logs, not a persistent audit database.
- Application is loopback-only; remote deployment and HTTPS proxy mode are not
  implemented. No supported remote/browser connection matrix yet.
- [Main CI](https://github.com/teemulin/Vordr/actions/runs/51637405573) after
  04-B passed strict type checking, lint, production build, 10 backend tests
  and 6 Chromium end-to-end tests. These cover anonymous access rejection,
  real fake-camera playback, permission denial and retry, session revocation,
  peer departure and delayed capture cleanup including a replacement peer.
- [CodeQL analysis](https://github.com/teemulin/Vordr/actions/runs/51637405255)
  completed on the same baseline. These automated checks do not prove physical
  camera or remote connectivity.

## Next steps

1. Completed 04-A/B: regression coverage and browser camera module refactor.
2. Review [ADR 0002](../adr/0002-private-https-reverse-proxy.md) (04-C), then
   implement the secure HTTPS reverse-proxy mode in 04-D, with private
   Tailscale Serve as the first deployment candidate.
3. Test on a real camera device and separate viewer device; record safe failure
   and recovery behavior before releasing v0.4.0.

The [release roadmap](10-release-roadmap.md) defines milestones and the
[implementation backlog](14-implementation-backlog.md) defines tasks and
acceptance criteria. Keep local task specifications private; synchronize
public task status based on actual merged changes and verification.
