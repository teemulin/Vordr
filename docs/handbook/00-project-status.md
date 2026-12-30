# Project Status

**Status:** Active
**Last Updated:** 2026-12-30
**Owner:** Vörðr Project

## Releases

**v0.3.0** covers the Node.js 26 and dependency updates. **v0.3.1** is a
maintenance release updating vulnerable dependencies without adding remote
access features.

## Current Sprint: Remote Access Planning

The application has a local administrator account, SQLite storage, Argon2id
password hashing, encrypted revocable sessions, login rate limiting, structured
authentication audit events, and HTTP security headers. Access to camera
signaling requires an authenticated session.

The application binds to loopback only. Audit events go to the application log;
operators are responsible for log collection and retention. The project is
not yet ready for remote deployment.

Backend tests and Chromium end-to-end tests run in GitHub Actions alongside
type checking, linting, and production builds.

## Next Milestone: Remote Access

Plan HTTPS and secure deployment behind Tailscale or Cloudflare Tunnel, including
origin validation, documentation, and security verification. Remote access is
planned for v0.4.0.
