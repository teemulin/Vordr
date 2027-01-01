# Vörðr

> A modern, secure and open-source remote camera server.

Vörðr is a privacy-first, self-hosted camera application for one operator. Its planned 1.0 use case is to turn a supported phone or computer browser into a camera and view its live video from another authorized device, without hosted video storage or an application-level media relay. Remote and mobile support must be verified before a stable release.

The project emphasizes modern software engineering practices, security by default, and maintainable architecture. It also serves as a professional portfolio project demonstrating high-quality software craftsmanship.

## ✨ Goals

- Secure by default
- Privacy-first architecture
- Self-hosted
- Modern TypeScript stack
- Cross-platform architecture
- Open source

## 🚧 Project Status

**Current milestone:** v0.4.0 – Safe private remote access (device pilot pending)

The current development version is **v0.4.0-rc.1**, an evaluation-only
prerelease candidate. The latest stable release is [v0.3.1](https://github.com/teemulin/Vordr/releases/tag/v0.3.1).
The real Mac/phone and Tailscale Serve pilot has not been run. Do not treat
this candidate as verified remote/mobile support or use it for production deployment.
The project is currently under active development. See the [release roadmap](docs/handbook/10-release-roadmap.md)
and [implementation backlog](docs/handbook/14-implementation-backlog.md) for the path to 1.0.

## 🛠 Technology Stack

- Node.js 26 LTS
- TypeScript
- Fastify
- WebRTC
- Vite
- pnpm
- Docker (planned)
- Vitest
- Playwright
- GitHub Actions

## Development

Run the complete type check and production build with:

```sh
pnpm typecheck
pnpm build
```

To run the full application locally, build it and create the administrator
account once. In Bash, read the password without echoing it or passing it as a
command-line argument:

```bash
pnpm build
IFS= read -rsp 'Administrator password: ' vordr_password
printf '%s\n' "$vordr_password" | pnpm admin:create
unset vordr_password
pnpm start
```

Use a password of 12–128 characters. Open `http://127.0.0.1:3000` and sign in to
use the camera. The server binds to loopback only in both access modes.
Sessions expire after eight hours and are invalidated on sign-out or server
restart. No remote service or additional setup is needed in default local mode.

### Private HTTPS proxy mode (pre-pilot)

The application now has an explicit, fail-closed HTTPS proxy mode described
in [ADR 0002](docs/adr/0002-private-https-reverse-proxy.md).
The two configuration values are:

| Environment variable | Purpose |
| --- | --- |
| `VORDR_ACCESS_MODE` | `local` (default) or `https-proxy` |
| `VORDR_PUBLIC_ORIGIN` | Required in proxy mode; the exact canonical HTTPS DNS origin, with a non-default port if applicable. Unset in local mode. |

The proxy must terminate trusted HTTPS, preserve the configured Host, discard
and replace untrusted forwarding metadata, forward HTTP/WebSocket to
`127.0.0.1:3000`, and restrict ingress to approved devices. The app does not
provision a proxy, network policy or TLS certificate. Both browsers must
sign in; no public port or identity-header authentication is supported.
Use the [controlled 04-E pilot procedure](docs/handbook/15-private-access-pilot.md)
only for real-device verification. **Do not enable production deployment until
that pilot verifies the provider, private media path and devices.** To return to local
mode, disable the proxy, unset both variables, and restart and sign in.

The latest automated tests use an isolated loopback TLS proxy with generated
test certificates. They are not evidence of physical camera or mobile
browser compatibility.

Chromium is the supported and tested browser. The browser must allow WebSocket
connections under CSP `connect-src 'self'`; browsers that do not match
WebSockets against `'self'` cannot use camera signaling.

### Authentication API

| Endpoint | Behavior |
| --- | --- |
| `GET /health` | Public health and version metadata |
| `GET /api/auth/session` | Returns `{ "authenticated": true }` or `{ "authenticated": false }` |
| `POST /api/auth/login` | Accepts JSON `{ "password": "…" }`; returns `204` and a secure session cookie, `401` for invalid credentials, or `429` when rate limited |
| `POST /api/auth/logout` | Returns `204`, revokes the current session and closes its signaling connections |

Authentication POSTs and WebSocket upgrades require the matching loopback
origin in local mode or the explicitly configured HTTPS origin and validated
proxy metadata in remote mode. All proxy-mode requests validate the trusted
loopback hop and external authority.

## WebSocket protocol

The server exposes `/ws` to signed-in browsers. Messages are JSON objects with
a `type` field. At most two signaling clients can connect at once; additional
connections are rejected until a slot is available. The current protocol supports:

| Client message | Server response |
| --- | --- |
| `{ "type": "hello" }` | `{ "type": "hello", "version": "0.4.0-rc.1", "peerCount": 1 }` (count varies) |
| `{ "type": "ping" }` | `{ "type": "pong" }` |

The first `hello` from a connection also notifies the other connected peer of
the updated peer count, so a camera that starts before its viewer can begin
streaming when the viewer joins. Subsequent `hello` requests only receive a
response on the requesting connection.

The server relays `offer`, `answer` and `ice-candidate` messages, and sends
`peer-left` when a client disconnects so remaining clients close their peer
connections and stop their camera tracks. The server sends a WebSocket ping
frame every 30 seconds and removes a peer that has not returned the matching
pong by the next interval. After a network outage, a signaling slot may take
up to about a minute to become available; retry the reload after that interval.
The browser also sends a JSON ping every 30 seconds; if no pong arrives by the next
interval, it stops capture and requires a reload, even without a viewer.
Browser timer scheduling can delay detection while the device is suspended.

Unknown message types receive `{ "type": "error", "message": "Unknown message type" }`.
Invalid JSON closes the connection.

If the browser reports a disconnected or failed WebRTC peer, Vörðr clears
both previews, stops local camera tracks and closes signaling so the other
peer is notified. Reload each browser that asks to reconnect, then start the
camera explicitly.
If signaling is already closing, a new capture is blocked and a pending
capture is discarded before publishing its preview or attaching tracks.
The camera never restarts automatically. This behavior is tested with
Chromium fake media and injected connection-state notifications; actual network
loss and real-device recovery still need the private-access pilot.

## 📚 Documentation

Project documentation is located in the `docs/` directory.

Key documents include:

- [Engineering Handbook](docs/handbook/README.md)
- [Current project status](docs/handbook/00-project-status.md)
- [Release roadmap](docs/handbook/10-release-roadmap.md)
- [Implementation backlog](docs/handbook/14-implementation-backlog.md)
- [Architecture](docs/handbook/05-high-level-architecture.md)
- [ADRs (Architecture Decision Records)](docs/adr/)

## 🤝 Contributing

Contributions are welcome. Please read `CONTRIBUTING.md` before opening issues or pull requests.

## 📄 License

This project is licensed under the MIT License.
