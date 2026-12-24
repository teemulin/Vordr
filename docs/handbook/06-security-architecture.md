# Security Architecture

**Version:** 0.1
**Status:** Active
**Last Updated:** 2026-12-24
**Owner:** Vörðr Project

---

## Purpose

This document describes the security architecture of the Vörðr project.

Security is considered a core design requirement and influences every architectural decision throughout the project.

---

## Security Philosophy

Vörðr follows a secure-by-default approach.

Security is designed into the system rather than added after implementation.

Every new feature should be evaluated from a security perspective before development begins.

---

## Security Principles

The project follows these principles:

- Secure by default
- Least privilege
- Defense in depth
- Privacy first
- Authentication before remote access
- Minimal attack surface
- Safe defaults
- No unnecessary data collection

---

## Authentication

Version 1.0 supports a single administrator account.

Authentication is required before accessing any protected functionality.

Passwords are never stored in plain text.

---

## Password Storage

Administrator passwords are protected using:

- @node-rs/argon2
- Strong password hashing
- Salted password hashes

Password hashes are never exposed through logs or APIs.

---

## Session Management

Authenticated sessions are managed using secure cookies.

Sessions should:

- Be encrypted
- Expire automatically
- Be invalidated after logout
- Use secure cookie settings

The local application provisions its only administrator from the server's
command line. It has no network setup endpoint. It binds to IPv4 loopback
and accepts browser login, logout and signaling only from its own loopback
origin.

The server keeps active session IDs in memory so logout can revoke a cookie
immediately and close its signaling sockets. Restarting the server invalidates
all sessions. The browser closes its peer connection and stops local camera
tracks when signaling closes or the peer leaves. Because the server does not
relay media, it cannot directly terminate a media connection between modified
clients.

See [ADR 0001](../adr/0001-local-administrator-and-session-revocation.md) for the
provisioning and revocation decision.

---

## Remote Access

Explicit HTTPS proxy mode is implemented; actual deployment remains unverified.
[ADR 0002](../adr/0002-private-https-reverse-proxy.md)
defines the v0.4 trusted same-host HTTPS reverse proxy, canonical
origin, proxy metadata validation, browser/session policy and threat model.
Tailscale Serve is the first private deployment candidate; Cloudflare
Tunnel with restricted access is a subsequent evaluation, not supported
today. The application listener stays on loopback; public application
ports, Funnel and unauthenticated camera access are not supported.

---

## Logging

Application logs are intended for operational monitoring.

Sensitive information must never be written to logs.

Examples include:

- Passwords
- Session tokens
- Authentication secrets
- Camera streams
- Personal information

Authentication requests emit structured `auth.login` and `auth.logout` audit
events with an outcome (`completed`, `rejected`, `rate_limited`, or `error`).
These events contain no passwords, session identifiers, IP addresses, or
request bodies. A completed logout records that the request completed, not
that a previously authenticated session existed. Default request logging is
disabled to avoid recording client addresses. Audit events use the Pino
application log; operators must configure collection, access control,
retention, and monitoring in their deployment environment. This is not a
tamper-proof audit trail.

---

## Database Security

SQLite stores only the minimum required information.

Sensitive values are protected using appropriate cryptographic techniques where applicable.

---

## WebRTC Security

WebRTC media streams are exchanged directly between peers whenever possible.

The backend coordinates signaling but does not process or store video streams.

---

## Security Headers

HTTP responses should include appropriate security headers.

Examples include:

- Content Security Policy
- X-Content-Type-Options
- Referrer Policy
- Frame protection

Helmet applies a same-origin Content Security Policy, frame protection, MIME
sniffing protection, and a no-referrer policy. Default local HTTP retains its
existing headers. Remote mode adds an exact WSS authority, host-only HSTS
and camera-only Permissions-Policy; both modes keep strict session cookies.
Remote ingress is validated before authentication, with a shared login-limit
bucket and no trust in forwarded identity. An early rejected WebSocket
upgrade must close the socket after flushing the rejection.

---

## Rate Limiting

Authentication endpoints should be protected against brute-force attacks.

Rate limiting is applied before authentication succeeds.

---

## Dependency Security

Project dependencies should:

- Be actively maintained
- Receive security updates
- Be reviewed before adoption
- Be updated regularly

Unused dependencies should be removed.

---

## Security Reviews

Major features should undergo a security review before release.

Security considerations should be documented alongside architectural decisions.

---

## Future Improvements

Future releases may introduce:

- Multi-user authentication
- Two-factor authentication
- Hardware security keys
- Additional audit capabilities

These features are intentionally outside the scope of Version 1.0.
