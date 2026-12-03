# 0010. Serve Synapse over HTTPS with a harness-made local CA

- Status: Accepted (the owner approved option 1 of the P3 spike E9 decision)
- Date: 2026-12-03

## Context

The P3 spike (runs 1 to 3) could not get Element X past "Enter your account provider": Continue did nothing and showed no
error. The cause was not found. Three unknowns shaped this change:

- **U1, the client well-known.** A first reading said the harness served none. The baseline probe of `v0.6.15` (2026-12-03,
  `node scripts/up.mjs synapse`, then `curl`) shows Synapse already answers `GET /.well-known/matrix/client` on 8008 with
  `200` and `{"m.homeserver":{"base_url":"http://10.0.2.2:8008/"}}`. Synapse does that whenever `public_baseurl` is set
  explicitly, and the harness sets it. So a missing well-known is not the explanation for run 3.
- **U2, trust.** Element X (Rust SDK) may fetch discovery over HTTPS and may or may not honour a user-installed CA
  (element-x-android issues 3152 and 3390 disagree). That is only settled by running the app against an https server with the
  CA installed, so the harness has to offer one.
- **U3, installing the CA.** That is P3's job, not the harness's. The harness only has to make one stable CA available.

## Decision

1. **A TLS front, not Synapse's own TLS.** A second compose service, `synapse-tls` (profile `tls`), terminates TLS and proxies
   to `synapse:8008`. The `synapse` service is untouched (same image, port `127.0.0.1:8008:8008`, command, volumes), so the
   http endpoint keeps working exactly as before. One Synapse cannot serve two different `base_url` values; the front answers
   the https well-known itself.
2. **nginx, pinned by digest.** The harness has no standalone proxy: Penpot's frontend image carries nginx but is not a proxy
   we can reuse. `nginx:1.28-alpine@sha256:a8b39bd9...` (index digest, `docs/pins/p3.md`) has `curl`, which the container
   healthcheck uses to verify the leaf against the CA. TLS 1.2 and 1.3 only.
3. **A local CA made with `openssl`.** `CN=qa-portfolio-harness local CA`, 3650 days, `CA:TRUE,pathlen:0`. The leaf is RSA 2048,
   365 days, `serverAuth`, SANs `DNS:localhost, IP:10.0.2.2, IP:127.0.0.1`. The CA is made once and reused (a second `up`
   leaves `ca.crt` byte-identical, because an emulator trusts one CA across runs). The leaf is made again when it is missing,
   does not verify against the CA, has other SANs, or has under 30 days left. Config files, not `-subj` (Git Bash on Windows
   rewrites a leading-slash argument). No npm crypto dependency; the host needs `openssl`, or `SYNAPSE_TLS=0`.
4. **The well-known on both schemes.** http: Synapse's own answer. https: `{"m.homeserver":{"base_url":"https://10.0.2.2:8448"}}`
   from the front, with `Access-Control-Allow-Origin: *`. The body holds the `m.homeserver` key only (element-x-android issue
   5081: a duplicate field made the SDK ignore `base_url`).
5. **Password login is asserted, not assumed.** `up` waits until the https well-known has exactly the expected body and
   `GET /_matrix/client/v3/login` over https lists `m.login.password`, using the CA, never `-k`.
6. **The CA is exposed additively.** `seed.json` (version stays 1) gains `tls`: `caCertPath`, `publicHttpsUrl`, `httpsPort`,
   `wellKnownHttp`, `wellKnownHttps`. The certificate is public. `ca.key` and `leaf.key` stay in `.harness/synapse/tls/`
   (mode 0600 where the filesystem has modes); the compose file mounts single files into the front and never `ca.key`.
7. **On by default, switchable.** `SYNAPSE_TLS=0` skips the front and the CA and leaves the pre-0.6.16 shape.
   `SYNAPSE_HTTPS_PORT` (default 8448) and `SYNAPSE_PUBLIC_HTTPS_URL` (default `https://10.0.2.2:8448`) are overridable.
   `SYNAPSE_DOWN_VOLUMES=1` also removes `.harness/synapse/tls`.

## Alternatives considered

- **Synapse terminating TLS itself.** It would change the `synapse` service and its listener, and could not answer a different
  well-known per scheme.
- **A `.test` hostname instead of `10.0.2.2`.** The emulator has no host mapping for it. Not done here.
- **Installing the CA in the system store, or via the device UI.** Not the harness's job; P3 decides.
- **Bitwarden with Vaultwarden over HTTPS.** The fallback if both P3 lanes fail the rescue run; this front is its prerequisite.

## Consequences

- Consumers repin after the release tag. P3 installs `caCertPath` on the emulator and points Element X at the https address
  (or the http one; both work).
- One more container (nginx alpine) per `up synapse`, unless `SYNAPSE_TLS=0`.
- Port 8448 on loopback must be free.
- The CA certificate is public; if its key ever leaves `.harness/`, delete `.harness/synapse/tls` and `up` again.
