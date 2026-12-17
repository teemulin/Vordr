# ADR 0001: Local administrator setup and session revocation

**Status:** Accepted

## Context

The application needs a single administrator before enabling any remote
access. A setup route on a new installation would let whoever reaches the
application first claim that account. Encrypted cookies alone cannot revoke
a copied cookie or terminate an already upgraded WebSocket.

## Decision

Provision the administrator with a local command that reads a password from
standard input and stores only its salted Argon2id hash in SQLite. Use
`@fastify/secure-session` for encrypted cookies, paired with a process-local
registry of active session IDs. Check the registry before upgrading signaling
connections. Revocation or expiry closes all signaling sockets for the
session; the browser stops its local media tracks and closes its peer
connection when signaling closes or the other peer leaves.

## Consequences

Restarting the server requires signing in again. This design targets a single
local server process. The server does not relay WebRTC media, so it cannot
force modified clients to terminate an existing peer-to-peer stream. Remote
access and a shared session store are outside this decision.
