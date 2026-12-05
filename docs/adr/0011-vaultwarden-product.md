# 0011. Add Vaultwarden as a P3 product (for the Bitwarden spike)

- Status: Accepted (the owner ruled on 2026-12-06 that Bitwarden Android with Vaultwarden over HTTPS replaces the dropped Element X lane, starting with a spike)
- Date: 2026-12-06

## Context

P3 needs a server for the Bitwarden Android app. Bitwarden clients derive every key on the device, so the server only stores what a
client sends: a seeded account cannot be made by an admin API call, it has to be registered with real client-side crypto. The app
refuses cleartext (`network_security_config.xml` at `bitwarden/android` `v2026.11.1-bwpm`: `cleartextTrafficPermitted="false"`, user CAs
trusted), so the server must be https, and ADR 0010 already gives the harness a local CA. This is harness plumbing: it claims no P3
case id.

## Decision

Each open decision (D1 to D12 of the build prompt) and the choice made:

1. **D1, TLS.** `ROCKET_TLS='{certs="/tls/leaf.crt",key="/tls/leaf.key"}'` inside the Vaultwarden container, no extra container. The leaf,
   its key and `ca.crt` are mounted as single read-only files; `ca.key` is never mounted. The image's own `/healthcheck.sh` copes with
   `ROCKET_TLS` (it switches to https, with `--insecure`); the compose healthcheck is stricter and runs `curl --cacert /tls/ca.crt
   https://127.0.0.1:80/alive`, so a broken chain makes the container unhealthy.
2. **D2, CA.** `ensureTls` is called on the Synapse TLS directory (`.harness/synapse/tls`), so the emulator trusts one CA and P3's CA
   install is unchanged. `SYNAPSE_*` names are not renamed. `SYNAPSE_DOWN_VOLUMES=1` removes that CA; the next `up vaultwarden` makes it.
3. **D3, port.** `VAULTWARDEN_HTTPS_PORT`, default 8449, on `127.0.0.1` only, mapped to the container's `ROCKET_PORT` (80).
4. **D4, env names.** `VAULTWARDEN_BASE_URL` (`https://127.0.0.1:8449`), `VAULTWARDEN_PUBLIC_URL` (`https://10.0.2.2:8449`, passed as
   `DOMAIN`), `VAULTWARDEN_HTTPS_PORT`, `VAULTWARDEN_DOWN_VOLUMES`.
5. **D5, sign-up.** `SIGNUPS_ALLOWED=false` with `SIGNUPS_DOMAINS_WHITELIST=p3.test`. In `is_signup_allowed` a non-empty whitelist
   overrides `SIGNUPS_ALLOWED`, so sign-up is limited to `@p3.test`, not closed. Closing it fully would need an admin token and an
   invitation (or a restart), which this decision does not add. No SMTP, so `send-verification-email` returns the token in its body.
6. **D6, account.** One account, `qa-vault@p3.test`, a generated 32-character master password, no hint, no 2FA, no items.
7. **D7, KDF.** PBKDF2-SHA256 at 600000 iterations: `PBKDF2KdfConfig.ITERATIONS` default, `libs/legacy-crypto/src/models/kdf-config.ts`
   line 18 at `bitwarden/clients` tag `cli-v2026.11.1`. Vaultwarden accepts it (its minimum is 100000).
8. **D8, registration shape.** The current one (`masterPasswordAuthentication` + `masterPasswordUnlock`, equal kdf and salt, salt = the
   trimmed lower-cased email). The old flat shape is also accepted by the server (HTTP 200 on registration); only the current shape was
   driven through `bw`.
9. **D9, data.** Named volume `vaultwarden_harness_data`.
10. **D10, server config.** `LOG_LEVEL=info`, no `ADMIN_TOKEN` (admin page off), web vault left on (unused), `DISABLE_ICON_DOWNLOAD=true`,
    `PUSH_ENABLED=false`, `SIGNUPS_VERIFY=false`.
11. **D11, proof script.** `scripts/live/vaultwarden-bw-proof.mjs` runs `@bitwarden/cli@2026.11.1` through `npx` (never in
    `package.json`) in a temporary app-data folder with `NODE_EXTRA_CA_CERTS` set to the CA, the password in an environment variable.
    It is a step of the advisory `p3-adapters.yml` (own `timeout-minutes`, path filters extended). It needs the npm registry in CI and
    has not run there before this change's first run.
12. **D12, version.** 0.6.17, in a separate release PR.

The `bw` CLI is GPL-3.0: the published tarball has no licence file, so the licence of record (owner ruling) is the root `LICENSE.txt`
of `bitwarden/clients` at tag `cli-v2026.11.1` (commit `44e7e9727ca78de9ca3e9a7ecea1f187165c8ce1`), which makes GPL v3.0 the default and
reserves the Bitwarden License for `/bitwarden_license`. Vaultwarden is AGPL-3.0 (`LICENSE.txt` at `1.37.5`).

## The registration proof

Route R1: a pure `node:crypto` module (`src/adapters/vaultwarden-crypto.ts`), no dependency.

- Server contract: `dani-garcia/vaultwarden` `1.37.5`, `src/api/identity.rs` and `src/api/core/accounts.rs`.
- Client scheme: `bitwarden/clients` `cli-v2026.11.1`, `master-password.service.ts`, `legacy-compat-key.service.ts`,
  `default-key-generation.service.ts`, `kdf-config.ts`. Master key `PBKDF2-SHA256(password, email, iterations)`; authentication hash
  `PBKDF2-SHA256(masterKey as password, password as salt, 1)` (the build prompt had these two swapped); stretch by HKDF-Expand (`enc`,
  `mac`); a 64-byte AES-CBC-HMAC user key wrapped as an EncString type 2; RSA 2048 (SPKI public, PKCS8 private wrapped with the user key).
  Current clients can register V2 accounts through the SDK behind a feature flag; the V1 shape is what Vaultwarden's server code takes
  and what was proven.
- Evidence: HTTP 200 on `register/finish`; then `bw` 2026.11.1 `login`, `unlock`, `sync`, `list`, `create item`, `get item` all exit 0
  and the item name round trips. A wrong password gives exit 1 ("Username or password is incorrect. Try again"); a duplicate registration
  gives HTTP 400 ("Registration not allowed or user already exists").
- Unit tests check the construction against `node:crypto` and by round trips; no Bitwarden known-answer value is cited, so the live `bw`
  proof is the oracle for the real scheme.
- Environment note: `bw` fails with `ECONNRESET` on loopback while proxy variables are set (observed in the cloud sandbox); the proof
  script removes them from `bw`'s environment.

## Alternatives considered

- **An nginx front** (ADR 0010 pattern). Not needed: `ROCKET_TLS` works and needs no second container.
- **A separate CA.** Would make the emulator install two CAs. Rejected (D2).
- **An admin-token invitation** to close sign-up completely. Adds an admin token and a restart dance; the whitelist is enough.
- **Registration through the web vault** with a headless browser (R3). Adds a browser to the harness; not needed.
- **`@bitwarden/sdk-internal` (GPL-3.0, WASM)** for the keys (R2). Not needed: R1 passed.

## Consequences

- P3 reads `.harness/vaultwarden/seed.json` (`account.email`, `account.masterPassword`, `tls.caCertPath`, `baseUrl`, `publicUrl`) and
  installs the CA on the emulator as it does for Synapse. It repins after the release tag. The P3 repo owns case ids and the `harness:up:vaultwarden` wrapper.
- At info level Vaultwarden logs one request line and one response line per call (method, route, status), for example
  `POST /identity/connect/token => 200 OK`. It does not log the user agent, so the server log shows that the app reached it but not
  which client did.
- Sign-up is limited to `@p3.test`, not closed. Port 8449 on loopback must be free.
- `SYNAPSE_DOWN_VOLUMES=1` removes the CA that Vaultwarden shares.
- The `httpsGet` helper is duplicated in the new adapter, and the TLS helper keeps its `SYNAPSE_*` names (found, not fixed).
