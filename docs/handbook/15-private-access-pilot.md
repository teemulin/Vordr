# Private Tailscale Serve pilot (04-E)

**Status:** Candidate procedure; real-device acceptance not yet performed.

Start here for a controlled personal-use test, not a production deployment.
[ADR 0002](../adr/0002-private-https-reverse-proxy.md) defines the security
boundary. The automated proxy and Chromium fake-media tests cover the
application, not the actual provider or mobile hardware.

## 1. Prepare the test

- One trusted computer hosts Vörðr and Serve. Use a phone camera browser and
  a separate desktop Chromium viewer (the host may also be the viewer).
  Record exact OS, browser and Tailscale versions and host/viewer arrangement.
- Install Tailscale on the approved devices using the official
  [macOS](https://tailscale.com/docs/install/mac) and
  [iOS](https://tailscale.com/docs/install/ios) instructions as applicable.
  The [Personal plan](https://tailscale.com/pricing) is free for personal,
  non-commercial use; confirm the actual plan, do not subscribe to paid
  services. Use a supported client, with no competing VPN or proxy.
  On macOS, the Standalone app is the vendor's recommended variant.
  Its settings can install the CLI integration; otherwise use the executable
  `/Applications/Tailscale.app/Contents/MacOS/Tailscale` instead of `tailscale`.
  Do not install two variants concurrently.
- Choose neutral, non-identifying node and tailnet DNS names **before**
  enabling HTTPS. In the admin console use the random tailnet DNS name and
  a neutral host name. Public certificate-transparency logs retain names;
  private reachability does not make certificate names private.
- Use only an operator-controlled test network and equipment, with explicit
  consent. Point the camera at a moving inanimate object. Do not record
  footage or enable capture unattended.

## 2. Restrict network access first

Confirm the actual [grants/ACLs](https://tailscale.com/docs/features/access-control)
before enabling Serve. Prefer an isolated pilot tailnet; if reusing a tailnet,
review its entire policy and avoid disrupting other services. An existing
allow-all rule is not acceptable: grants and ACLs combine additively.

Authorize only the two participating browser devices to reach the host on
TCP 443. For the media path, authorize only traffic needed between the
participating peers, in both directions. Use exact device selectors (for
example host aliases mapping to their current Tailscale addresses), not
a whole account/group, wildcard source/destination or subnet. WebRTC chooses
UDP ports dynamically, so any necessary UDP allowance must remain restricted
to that specific pair. Review and test both IPv4 and IPv6 if present.
Do not enable subnet routing, exit nodes, public STUN/TURN, or blanket
access to make this test pass. Tailnet policy does not constrain non-tailnet
ICE routes; use networks that exclude unapproved media paths. If these
restrictions cannot be established, stop and defer the combination.

Use the [policy tests](https://tailscale.com/docs/reference/syntax/policy-file)
to check intended access and denial (including an actual non-participating
device); verify enforcement in step 4. Review the existing Serve/Funnel
configuration. Use a clean test host/port, never replace unrelated services.
No publicly accessible listener, Funnel, router port forwarding or
certificate bypass is permitted.

## 3. Start the pilot application

Use a clean checkout of the reviewed main commit and its lockfile. Install
the versions specified in `package.json` (Node.js 26 LTS, declared pnpm).
From the repository root (Bash):

```bash
pnpm install --frozen-lockfile
pnpm build
# Fresh database only: create the administrator interactively.
IFS= read -rsp 'Administrator password: ' vordr_password
printf '%s\n' "$vordr_password" | pnpm admin:create
unset vordr_password
```

Use a unique 12–128 character password; skip provisioning if the administrator
already exists. Never send or paste the password into a report. Confirm the
working directory/storage are the intended isolated test environment.

After network policy verification, get the host's canonical MagicDNS
name from the Tailscale admin console. In one terminal run:

```bash
# Replace the example with the actual canonical origin (no trailing slash).
VORDR_ACCESS_MODE=https-proxy \
VORDR_PUBLIC_ORIGIN='https://<machine>.<tailnet>.ts.net' pnpm start
```

In a second terminal enable **foreground private Serve** on the same host:

```sh
tailscale serve --https=443 http://127.0.0.1:3000
```

Keep these terminals open. Follow the vendor's HTTPS consent steps only after
reviewing certificate name disclosure. Check `tailscale serve status` in
another terminal and confirm the exact origin matches the configured value,
the upstream is IPv4 loopback, and the endpoint is private Serve only.
Inspect `tailscale funnel status` on variants supporting it; do not use
Funnel. If status or access is unexpected, terminate Serve immediately.
Confirm the application listens only on 127.0.0.1:3000.

Before providing credentials, check that both approved browsers reach valid
HTTPS with no certificate warnings, and that non-approved tailnet and
outside-tailnet devices cannot reach the endpoint. Test only with authorized
equipment and never open a port to perform the denial check. Stop if any
check fails or cannot be verified.

### Verify Serve before sign-in

Before signing in or starting capture, verify that the installed Serve
version actually replaces client-supplied forwarding metadata, rather than
trusting it.
From an approved desktop terminal (not a direct backend request), repeat
the same read-only anonymous session request through the private origin with
and without deliberately invalid synthetic forwarding headers. Keep TLS
validation enabled; use the actual origin, with no trailing slash:

```sh
origin='https://<machine>.<tailnet>.ts.net'
curl -q --silent --show-error --max-time 10 --write-out '\nHTTP %{http_code}\n' \
  "$origin/api/auth/session"
curl -q --silent --show-error --max-time 10 --write-out '\nHTTP %{http_code}\n' \
  -H 'X-Forwarded-Host: foreign.example.test' \
  -H 'X-Forwarded-Proto: http' \
  -H 'X-Forwarded-For: invalid' \
  -H 'Tailscale-User-Login: synthetic@example.test' \
  "$origin/api/auth/session"
curl -q --silent --show-error --max-time 10 --write-out '\nHTTP %{http_code}\n' \
  -H 'Origin: https://foreign.example.test' \
  "$origin/api/auth/session"
```

The first two requests must return HTTP 200 and
`{"authenticated":false}`; the backend requires canonical singleton
forwarded values, so passing the invalid inputs through unchanged would
fail that admission check. The final request must return HTTP 403 (the
proxy must not rewrite a foreign request origin to make it admissible).
No credentials, cookies, or private headers are needed. An unauthenticated
WebSocket upgrade with the correct origin must be rejected; the anonymous
session endpoint itself intentionally succeeds with an unauthenticated state.
Record only the installed version, status/boolean outcomes and pass/fail;
never retain raw headers, identities, or addresses. If these outcomes differ,
stop the pilot and inspect the deployed provider contract; do not weaken the
application's admission checks.

Only after the private-network checks and all three metadata probes pass,
open the HTTPS origin in a fresh unsigned-in desktop browser. In its local
Developer Tools, initiate an anonymous WebSocket to the same origin (in the
console, `new WebSocket("wss://" + location.host + "/ws")`). Confirm in the
Network panel that the handshake is rejected, not a successful HTTP 101
upgrade. Stop on unexpected success; do not record raw diagnostics.

Once these checks pass, sign in separately to Vörðr in the two participating
browsers. Only the phone should select **Start Camera**. The desktop should
show the remote preview. A successful page load alone is not a media test.

## 4. Verify and record evidence

Use one ordinary desktop Chromium browser in a separate tab for local
diagnostics (Developer Tools Network and `chrome://webrtc-internals`).
Do not export or share diagnostics: they may contain private addresses,
signaling, identifiers or credentials. Verify the authenticated `wss://`
upgrade to the configured HTTPS host and successful signaling on both peers
(use local browser diagnostics appropriate to each platform). Verify the
selected connection independently: in WebRTC transport stats follow
`selectedCandidatePairId` to its local/remote candidate records (see
[WebRTC statistics spec](https://www.w3.org/TR/webrtc-stats/)). Check that
the selected pair matches the participating devices' private tailnet route,
using local interface/route evidence as necessary. Confirm incoming video
frames/bytes increase over time. Check at the beginning, during and end of
the test, and after recovery or a selected-pair change. A tailnet DERP path
can carry encrypted overlay traffic; it is not an application media relay.
Neither a connected tailnet nor successful WSS proves the selected ICE
route. If address information is hidden or the route cannot be independently
confirmed, record it as unknown (not a pass). Stop capture on unapproved
or unknown paths; do not loosen browser/network security to get a pass.

Record test date, reviewed commit, versions and network classes (e.g. phone
on cellular, desktop on trusted Wi-Fi; no provider identifiers). Record
PASS, FAIL or NOT RUN, actual observed outcomes and recovery steps for each
row. No row starts as passed.

| Check | Required success | Result |
| --- | --- | --- |
| Local regression | After rollback, local sign-in and camera still work; loopback only | Not run |
| Private network | Both approved browsers reach valid HTTPS; a non-approved tailnet device and a device outside the tailnet cannot reach it; no exposed port 3000 | Not run |
| Serve metadata | Installed version recorded; legitimate and synthetic invalid forwarding inputs return 200/unauthenticated through private HTTPS; foreign Origin returns 403 | Not run |
| Application access | Fresh unsigned-in browser has no camera access; anonymous session returns 200 with authenticated:false, anonymous WS upgrade is rejected, authenticated peers reach WSS | Not run |
| Explicit capture | No camera activation on page load or sign-in; denying permission leaves camera off; then explicitly allow and start | Not run |
| Fresh private media | A moving object visibly updates for at least 5 minutes, frames increase, selected path authorized throughout | Not run |
| Lock/background | Lock and background phone separately; when video ceases, the viewer visibly indicates loss and never labels stale video live | Not run |
| Network loss | Interrupt sender connectivity; stale playback visibly ceases or reports loss; restore network and repeat | Not run |
| Peer departure | Close viewer; sender tracks stop and preview clears; no automatic capture when viewer returns | Not run |
| Sign-out | Sign out each side in separate repetitions; close signaling, clear preview and release camera; signed-out browser cannot reconnect anonymously | Not run |
| Server restart and recovery | Stop/restart server; old sessions no longer authorize signaling; sign in and explicitly start again for fresh frames | Not run |

Repeat fresh playback after failures; record actual recovery. Manual
reload/sign-in and another explicit Start Camera are acceptable.
No silent reactivation. For a policy denial check, use a separate
non-participating device with permission to perform the test, not public
sharing or a network scanner. Policy tests supplement, not replace, real
denied-device reachability evidence. Stop if the browser/device combination
does not satisfy the gate; record gaps for a focused reviewed fix.
The real combination is supported only after all required evidence and CI
have been reviewed. Do not infer platform-wide support.

## 5. End the pilot or roll back

Sign out/close the camera and viewer, confirm camera indicators stop, then
interrupt foreground Serve (Ctrl-C) before stopping the application.
Check that Serve is no longer active on the pilot endpoint; if it persists,
run `tailscale serve --https=443 off` **only** for the test endpoint and
recheck. Do not reset unrelated configurations. Remove only temporary pilot
access rules/devices if no longer needed, with the operator's approval.
Keep the application local-only by unsetting both Vörðr variables and
restarting:

```sh
unset VORDR_ACCESS_MODE VORDR_PUBLIC_ORIGIN
pnpm start
```

Open `http://127.0.0.1:3000` and sign in again. Stop the local test when
finished. Keep only the redacted acceptance matrix for review. A failed or
unrun gate blocks 04-E and stable v0.4.0; do not mark the backlog complete
or claim verified remote/mobile support. The v0.4.0-rc.1 evaluation candidate
does not satisfy these gates.

## Vendor references (reviewed 2026-12-24)

- [Serve](https://tailscale.com/docs/features/tailscale-serve) and
  [CLI/disable commands](https://tailscale.com/docs/reference/tailscale-cli/serve)
- [macOS client variants](https://tailscale.com/docs/concepts/macos-variants)
  and [CLI](https://tailscale.com/docs/reference/tailscale-cli)
- [Grants](https://tailscale.com/docs/reference/syntax/grants) and
  [HTTPS and certificate transparency](https://tailscale.com/docs/how-to/set-up-https-certificates)
