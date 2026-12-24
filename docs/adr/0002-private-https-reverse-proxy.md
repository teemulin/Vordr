# ADR 0002: Private HTTPS reverse proxy and remote access threat model

**Status:** Accepted on reviewed merge; implementation pending (04-D)
**Date:** 2026-12-24

## Context

The verified v0.3 baseline is local HTTP on IPv4 loopback, with browser
capture and a single administrator identity (see [ADR 0001](0001-local-administrator-and-session-revocation.md)).
v0.4 needs a secure browser context on two authorized devices without
exposing an application port or transferring media through the server.
Browser camera permissions and trusted signaling are separate from WebRTC
media connectivity. This decision specifies the contract for implementation;
it does not claim that remote access currently works.

## Decision

### Deployment and trust assumptions

- Default to the existing local-only mode. Explicitly enable remote mode
  only for a trusted, operator-managed HTTPS reverse proxy on the same host.
  Use Tailscale **Serve**, not Funnel, as the first pilot. TLS terminates at
  the proxy; its upstream target is the existing HTTP listener at
  `127.0.0.1:3000`. Never bind to a LAN, tailnet or public address.
- Keep the proxy, application host, application code and both authenticated
  browsers within the trust boundary. The proxy can read the application
  HTTP/WS traffic, including credentials and signaling. Loopback restricts
  network reachability but does not authenticate the proxy process. This
  deployment assumes trusted local processes and no untrusted local users or
  competing listening service; hostile shared hosts and additional proxy hops
  are unsupported. Do not equate headers with cryptographic proof of a proxy.
- Require a trusted browser-valid HTTPS certificate for the exact external
  hostname. The operator must explicitly authorize the sender and viewer
  devices in the tailnet policy, including their required peer media path.
  An initial allow-all policy is not sufficient. No public Funnel, router
  port forwarding, unrestricted tunnel, certificate bypass, or public
  camera link. Verify an unauthorized device cannot reach the HTTPS service.
  Use non-identifying device/tailnet names before enabling certificates:
  certificate transparency publishes certificate names even for private
  services. Review proxy/provider log collection and access controls.
- Users must still sign in to Vörðr on each browser. Tailnet membership,
  forwarded identity headers or possession of the hostname never grant
  application authentication. Keep the existing single administrator
  and maximum of two authenticated signaling connections; no separate
  viewer accounts, identity-provider integration or user sharing.
- Cloudflare Tunnel with restricted access is a later candidate (05-C),
  not an implicit supported proxy. Its own access and metadata contract
  must be reviewed and verified before enabling it. No paid services or
  external relay are introduced.

### Explicit configuration and canonical origin (04-D)

| Mode | Configuration | Expected browser origin | Listen address |
| --- | --- | --- | --- |
| Local (default) | `VORDR_ACCESS_MODE=local` or unset; no public origin | Existing matching `http://localhost[:port]` or `http://127.0.0.1[:port]` | `127.0.0.1:3000` |
| HTTPS proxy | `VORDR_ACCESS_MODE=https-proxy` and `VORDR_PUBLIC_ORIGIN` | One configured HTTPS origin, e.g. `https://camera.example.test` (illustrative, not a deployment) | `127.0.0.1:3000` |

Parse and validate configuration before binding. Reject unknown or empty
mode values, a public origin supplied in local mode, a missing or invalid
origin in proxy mode, HTTP, credentials, paths, query strings, fragments,
wildcards, IP literals, and non-canonical DNS authorities. Require the exact
canonical serialized HTTPS origin (lowercase DNS name and port only if
non-default); no trailing slash. Do not infer the origin from a request,
proxy header, environment other than the explicit configuration, or DNS
lookup. Use the same validated policy for HTTP and WebSocket requests.
Keep the local-mode behavior, local account provisioning and port unchanged.

### Forwarded metadata and HTTP/WS validation

Keep Fastify `trustProxy` disabled in both modes. The application does not
use request-derived protocol or host, or proxy-supplied IP or identity, for
authorization. In local mode forwarded metadata has no effect; preserve the
existing matching loopback origin rule on login, logout and WS upgrades.

In HTTPS proxy mode, validate every request (including static files, API,
health and WebSocket handshake) before serving it or accessing the session:

- Require the actual TCP peer to be the configured IPv4 loopback address,
  not a reported client IP. Require one raw `Host` and one
  `X-Forwarded-Host`, both equal to the configured external authority, and
  one `X-Forwarded-Proto` equal to `https`. Require a single
  `X-Forwarded-For` containing one syntactically valid IPv4 or IPv6 address
  (no port, list or zone). Validate it but do not use or log it. Do not
  consult RFC 7239 `Forwarded`, other forwarding or identity headers.
- Check raw header occurrences before Node/Fastify merges duplicates.
  Reject missing required values, duplicate or list-valued authority,
  scheme, client-address or Origin headers, malformed values and conflicts.
  Do not accept the first or last item of a forwarded chain or reinterpret
  a mismatched request as local. Respond with a generic rejection, without
  reflecting metadata. The trusted proxy must discard client-provided
  forwarding metadata and supply its own values.
- Require exactly one `Origin` header equal to the configured HTTPS
  origin on all authentication POSTs and WebSocket handshakes. Reject
  absent, null, foreign, malformed and ambiguous origins. For normal
  read-only HTTP navigation and assets, an Origin header may be absent;
  authority/proxy checks still apply. If supplied, it must be canonical and
  match the configured origin. No permissive CORS; never treat Origin
  as authentication. Reject unauthenticated upgrades even with valid
  metadata. Keep the public health endpoint limited to non-sensitive status
  and version within the admitted private deployment.
- Keep login rate limiting at five attempts per minute. In proxy mode
  deliberately share a single rate-limit bucket across the one administrator
  and all proxy traffic; do not key on a client-supplied address or weaken
  the existing limit to make two devices work. A trusted-network client can
  temporarily exhaust the bucket; document this availability trade-off.
- This contract is compatible in principle with the Tailscale v1.106.7 Serve
  TCP HTTP upstream implementation: the reviewed reverse-proxy source
  preserves the incoming Host and sets forwarded host, TLS scheme and source
  address from the request/context. Go's Rewrite contract clears standard
  forwarded headers before the rewrite. This is **source evidence, not a
  deployed test**. Verify the actual installed version and proxy behavior
  with legitimate and injected metadata before accepting 04-E. Require
  HTTPS-only Serve configuration; do not rely on proxy behavior for HTTP
  requests. If a provider cannot satisfy the contract, keep remote mode
  unavailable rather than allow arbitrary headers or add trust hops.

### Browser policy and session lifecycle

- Retain the encrypted host-only `__Host-vordr` cookie with `Secure`,
  `HttpOnly`, `SameSite=Strict`, `Path=/`, no Domain and eight-hour expiry.
  Never relax Secure for the proxy's HTTP loopback hop. Do not share sessions
  between local and remote hosts. Keep authentication API responses
  `Cache-Control: no-store` and prevent proxy caching of those responses.
- Keep ADR 0001's process-local revocation registry, local password
  provisioning, Argon2id, sign-out/expiry/restart behavior, message validation
  and two-client limit. No authentication from proxy headers.
- Keep same-origin scripts/styles/fonts/images, MIME protection, no-referrer,
  frame denial and `frame-ancestors 'none'`. In remote mode extend
  `connect-src 'self'` with only the exact corresponding `wss://` authority
  (including a configured non-default port), because WebSocket support for
  CSP 'self' differs by browser. No broad scheme or wildcard allowance.
  Apply host-only HSTS in remote HTTPS responses (`max-age=31536000`,
  no includeSubDomains or preload); no HSTS or automatic HTTPS upgrade
  in local mode. HSTS deliberately persists at the remote hostname if
  proxy mode is disabled. Do not use redirect or upgrade directives as
  substitutes for verifying HTTPS ingress. Restrict Permissions-Policy in
  remote mode to own-origin camera access and no microphone access.
- Browser capture remains video-only and starts only on a deliberate
  **Start Camera** action after sign-in, even if a browser has remembered
  permission. The operator must control the device and have the consent
  of people in view. Keep browser/OS capture indicators visible and the
  local preview truthful; no hidden capture, background auto-start, audio,
  recording or cloud storage. Use a test object for acceptance, not people.
- On sign-out, expiry, server/socket loss or peer departure, normal clients
  close the peer connection, stop local tracks and clear previews. Late camera
  results must release their tracks and not replace a new stream. The camera
  must not restart without another explicit action. Verify visible failure /
  interruption and fresh frames during 04-E. If those guarantees are not
  met on a supported device, block the release until the problem is fixed.
  Revocation stops server signaling immediately, not arbitrary pre-existing
  media or recordings on compromised/modified clients. Likewise the server
  cannot force a disconnected or non-cooperating browser to release its
  camera. Do not claim remote kill-switch or independent media identity.

### Media path and privacy

```text
authorized browser A -- HTTPS/WSS --> private TLS proxy -- HTTP/WS loopback --> Vörðr
authorized browser B -- HTTPS/WSS --> private TLS proxy -- HTTP/WS loopback --> Vörðr
browser A <----------------- WebRTC ICE + DTLS-SRTP media -----------------> browser B
```

Signaling carries offers, answers and ICE candidates, not video. Browser
WebRTC media is protected by DTLS-SRTP; the application and signaling
service are trusted to coordinate the intended peers. The media path may
use a viable peer-to-peer route (tailnet or authorized local network);
successful HTTPS/WSS does not prove that the selected route passes media,
or that all media traverses the tailnet. Do not add a public STUN/TURN
server, central relay, public port or paid NAT traversal in 04-D. Evaluate
the actual selected candidate type and network class separately in 04-E
without publishing addresses or SDP. If there is no viable private,
authorized path, report the limitation; decide on additional connectivity
in 05-B rather than weakening the trust boundary.

The backend does not capture, store or relay video. Keep audit events
category/outcome only. No raw passwords, session identifiers/cookies,
forwarded identities or IPs, SDP/ICE candidates, raw signaling payloads,
media frames, headers or sensitive exception details in logs or CI
artifacts; sanitize rejection/error logging and cap workloads as
appropriate. The operator controls log access and retention; a receiving
browser can still display or record media outside the application's control.

## Threat model and verification gates

| Threat / failure | Required control | Evidence before release |
| --- | --- | --- |
| Unapproved remote device or public reachability | Private Serve, narrow tailnet grants, loopback-only backend, application login | 04-D binding/config tests; 04-E allowed sender/viewer and denied device, no public exposure |
| Host confusion, downgrade, spoofed proxy metadata | Explicit HTTPS origin, trusted local peer, raw singleton matching headers, no dynamic trust | 04-D invalid config and remote request matrix: mismatched/duplicate/missing Host and forwarded values, invalid client IP, non-HTTPS and non-loopback rejected; local regressions |
| Cross-site login/logout or WebSocket hijacking | Exact canonical Origin and active session for WS, strict cookies, no cross-origin allowance | 04-D valid remote login/WS; denied missing/null/foreign/duplicate Origin, unauthenticated, revoked and over-capacity upgrades |
| Credential guessing, cookie replay or expiry | Existing rate limit, encrypted host-only cookie, revocation registry | 04-D verify cookie attributes/deletion, rate limit cannot be bypassed by spoofed IP, old cookie rejected, live socket closed on revoke/expiry; normal-client track cleanup |
| Script injection, framing or mixed content | Restricted CSP/WS authority, no-referrer, frame/MIME controls, remote HSTS and Permissions-Policy | 04-D verify response headers, same-origin authenticated flow over test HTTPS/WSS; negative cross-origin tests; unchanged local policy |
| Credentials, addresses or media leaked into logs | Minimal audit, sanitized failures, no storage/relay | 04-D verify log output for auth and malformed signaling with synthetic inputs; 04-E no personal data in report |
| Accidental camera activation, late result or stale video | Explicit consent/action, visible preview, expiry/peer leave/stop and stale-result cleanup | Retain 04-A/B Chromium tests; 04-E real phone + viewer, fresh moving object frames for five minutes and safe permission-denial/loss/recovery |
| HTTPS works but media fails; modified client ignores revocation | Independent media-path validation; fail visibly; acknowledge enforcement limits | 04-E separate TLS/WSS and media results; do not advertise unsupported path; 05-A/B improve verified recovery/connectivity |

04-D implements and tests only the application trust contract, including an
isolated HTTPS reverse-proxy fixture with test certificates trusted by the
test client, and real upgrades. Unit/integration and desktop fake-media tests
do not establish Tailscale, physical camera or mobile support. 04-E uses the
actual private provider, separate real devices and explicit consent; it is
a release gate, not inferred from CI. Keep rollback straightforward: disable
Serve, stop the remote-mode process, restart in default local mode and sign in
again. All changes remain subject to the normal reviewed PR workflow.

## Alternatives and consequences

- Direct LAN/public HTTP, arbitrary host-derived origins and blanket
  `trustProxy: true` were rejected: they enlarge the trust boundary.
- Application-managed public TLS, a separate identity system, TURN or a
  media relay were deferred: they add operational and privacy burden before
  a need is demonstrated.
- Private Serve provides an operator-managed deployment path with no new
  application dependency. It still requires a provider account/network
  policy, certificate metadata disclosure and real connectivity tests. No
  claim of anonymous or provider-independent networking is made.

## References

Reviewed 2026-12-24:

- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve),
  [grants and access controls](https://tailscale.com/docs/features/access-control/grants),
  [initial ACL policy](https://tailscale.com/docs/reference/examples/acls),
  [certificate transparency](https://tailscale.com/docs/how-to/set-up-https-certificates),
  and [Funnel (public access)](https://tailscale.com/docs/features/tailscale-funnel).
- [Tailscale Serve v1.106.7 rewrite](https://github.com/tailscale/tailscale/blob/v1.106.7/ipn/ipnlocal/serve.go#L999-L1027)
  and [forwarded header function](https://github.com/tailscale/tailscale/blob/v1.106.7/ipn/ipnlocal/serve.go#L1159-L1167);
  [Go ReverseProxy Rewrite contract](https://pkg.go.dev/net/http/httputil#ReverseProxy).
- [Fastify trustProxy](https://fastify.dev/docs/latest/Reference/Server/#trustproxy)
  and [request metadata](https://fastify.dev/docs/latest/Reference/Request/).
- [W3C Secure Contexts](https://www.w3.org/TR/secure-contexts/),
  [Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/),
  [CSP connect-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src),
  [secure cookies](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie),
  and [HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security).
- [RFC 8827: WebRTC security architecture](https://www.rfc-editor.org/rfc/rfc8827.html),
  [WebRTC connectivity](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Connectivity),
  and [Cloudflare Tunnel fundamentals](https://developers.cloudflare.com/tunnel/concepts/).
