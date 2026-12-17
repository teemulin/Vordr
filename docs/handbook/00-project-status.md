# Project Status

**Status:** Active
**Last Updated:** 2026-12-17
**Owner:** Vörðr Project

## Releases

The latest published release is **v0.1.0 Initial Public Preview**, combining
Foundation and the Walking Skeleton. The next planned release is
**v0.2.0 Authentication**; it has not yet been published.

## Current Sprint: Authentication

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
planned for v0.3.0.
