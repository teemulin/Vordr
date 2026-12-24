# High-Level Architecture

**Version:** 0.1
**Status:** Active
**Last Updated:** 2026-12-24
**Owner:** Vörðr Project

---

## Purpose

This document provides a high-level overview of the Vörðr system architecture.

It describes the major components of the application and how they interact without focusing on implementation details.

---

## Architecture Overview

The HTTPS/reverse-proxy application contract is implemented for v0.4;
real provider/device acceptance is still required. Default local mode serves
loopback HTTP and same-origin WebSockets only.
See the [project status](00-project-status.md) for verified functionality and
[ADR 0002](../adr/0002-private-https-reverse-proxy.md) for the HTTPS
proxy and separate media path.

                Browser
                    │
          getUserMedia()
                    │
                    ▼
          Vite Frontend
             (TypeScript)
                    │
         HTTPS / WebSocket
                    │
                    ▼
            Fastify Backend
        ┌──────────────────────┐
        │ Authentication       │
        │ REST API             │
        │ WebSocket Signaling  │
        │ Audit Logging        │
        └──────────────────────┘
                    │
                    ▼
              SQLite Database

---

## Component Overview

### Browser

The browser is responsible for:

- Camera access using `getUserMedia()`
- Displaying the user interface
- Establishing WebRTC connections
- Communicating with the backend

---

### Frontend

The frontend provides:

- Administrator interface
- Live camera preview
- Authentication views
- WebRTC client
- Communication with the backend API

The authenticated camera entry point is `apps/web/src/camera.ts`. It
coordinates four browser-only modules:

- `camera-view.ts`: camera controls, status and video preview rendering.
- `local-camera.ts`: owns the captured stream and stops its media tracks.
- `camera-peer.ts`: owns the WebRTC connection, negotiation and ICE state.
- `camera-signaling.ts`: owns the WebSocket and validates incoming messages.

The coordinator closes the peer and stops the local camera before clearing
the previews on sign-out, signaling close or peer departure. A capture
result is accepted only for the still-current, open peer connection; stale
results stop their tracks without altering a replacement camera. The protocol
and server-side authentication and signaling boundaries are unchanged.

---

### Backend

The Fastify backend is responsible for:

- Authentication
- Session management
- REST API
- WebSocket signaling
- Security middleware
- Audit logging
- Application configuration

The backend never accesses the camera directly.

---

### Database

SQLite currently stores the administrator account and password hash. Active
sessions are process-local; audit events are written to the application log,
not an SQLite audit table. Application settings may be added when justified.

Version 1.0 intentionally avoids unnecessary database complexity. See
[ADR 0001](../adr/0001-local-administrator-and-session-revocation.md).

---

## Design Principles

The architecture follows several important principles:

- Separation of responsibilities
- Minimal dependencies
- Clear component boundaries
- Secure-by-default design
- Maintainable structure
- Incremental evolution

---

## Data Flow

Typical request flow:

1. User opens the web interface.
2. The browser authenticates with the backend.
3. The browser requests camera access.
4. Camera video is captured locally.
5. WebRTC negotiation is performed through Fastify WebSockets.
6. Media streams are exchanged directly between browsers.
7. The backend coordinates signaling but does not relay video.

---

## Security Model

Security is implemented in layers.

Authentication occurs before remote access.

Sensitive information is never written to application logs.

Video streams remain peer-to-peer whenever possible.

---

## Future Expansion

The architecture is designed to support future features without major redesign.

Potential future extensions include:

- Multiple cameras
- Recording
- Motion detection
- Home automation integrations
- Plugin architecture
- Native desktop applications

These capabilities are intentionally outside the scope of Version 1.0.
