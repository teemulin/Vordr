# Project Status

**Status:** Active
**Last Updated:** 2026-12-31
**Owner:** Vörðr Project

## Releases

Latest stable release: **[v0.3.1](https://github.com/teemulin/Vordr/releases/tag/v0.3.1)**
(dependency security fixes). Current development version: **v0.4.0-rc.1**.
This prerelease candidate includes the camera lifecycle refactor, explicit
HTTPS proxy contract and dependency fixes. The 04-E physical device pilot
is still pending; the candidate is not verified for remote or mobile production
use. Stable v0.4.0 remains gated on that pilot.

## Verified baseline

- Browser-local camera preview and two-peer WebRTC signaling; a single
  administrator identity with local command-line provisioning.
- SQLite storage, Argon2id password hashing, encrypted revocable sessions,
  login rate limiting, structured authentication audit events and HTTP security
  headers. Audit events are application logs, not a persistent audit database.
- Application is loopback-only. Explicit HTTPS proxy mode is implemented
  according to the reviewed ADR; the actual private provider deployment and
  remote/browser connection matrix remain unverified until 04-E.
- [Main CI](https://github.com/teemulin/Vordr/actions/runs/51648773476) after
  04-D passed strict type checking, lint, production build, 70 backend tests
  and 6 Chromium end-to-end tests. The backend tests also cover the explicit HTTPS proxy boundary, real TLS/WSS,
  rejected metadata and session teardown. The browser tests cover anonymous access rejection,
  real fake-camera playback, permission denial and retry, session revocation,
  peer departure and delayed capture cleanup including a replacement peer.
- [PR #33](https://github.com/teemulin/Vordr/pull/33) updated the static-file
  glob dependency; the [main CI](https://github.com/teemulin/Vordr/actions/runs/52945384684)
  passed after merge. The change passed 71 backend and 7 Chromium tests,
  with zero known vulnerabilities in full and production dependency audits
  at the time of verification.
- [CodeQL analysis](https://github.com/teemulin/Vordr/actions/runs/51648772779)
  completed on the same baseline. These automated checks do not prove physical
  camera or remote connectivity.

## Next steps

1. Completed 04-A/B: regression coverage and browser camera module refactor.
2. The reviewed [ADR 0002](../adr/0002-private-https-reverse-proxy.md)
   defines the implemented 04-D application contract. Tailscale Serve is the
   first private deployment candidate.
3. Follow the [candidate 04-E pilot procedure](15-private-access-pilot.md)
   on a real camera device and separate viewer device; record safe failure
   and recovery behavior before releasing stable v0.4.0.

The [release roadmap](10-release-roadmap.md) defines milestones and the
[implementation backlog](14-implementation-backlog.md) defines tasks and
acceptance criteria. Keep local task specifications private; synchronize
public task status based on actual merged changes and verification.
