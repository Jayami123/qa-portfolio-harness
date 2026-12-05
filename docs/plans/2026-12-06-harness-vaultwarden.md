# Harness: add Vaultwarden as a P3 product (plan)

Branch `feat/2026-12-06-harness-vaultwarden`, base `origin/main` = tag `v0.6.16` (`2f2cd34`, main had not moved). Case coverage: none (harness plumbing).

## Phases

1. **Phase 0, preflight.** Repo clean, identity set, Docker up, no `qa-harness-*` container, `npm ci`, baseline `npm run check` (1080 tests, 1079 pass, 0 fail, 1 skipped).
2. **Phase 1, read and probe.** Image facts (digest, platforms, healthcheck, user). A minimal skeleton the harness can start (id, config, compose, adapter that does secrets, TLS, up, https wait). The registration proof with the official `bw` CLI by routes R1, R2, R3 in order. No route that `bw` accepts is an E4 stop. Probe scripts stay uncommitted.
3. **Phase 2, build.** Crypto (pure), seed, adapter seeding, `p3-seed-check`, proof script, tests. `npm run check` green after each commit.
4. **Phase 3, live verification** through `npm run up/down` and `scripts/ready.mjs` only.
5. **Phase 4, docs, ADR 0011, pins, README, CHANGELOG Unreleased, push, feature PR.** HOLD H1.
6. **Phase 5, release PR** only after the owner says "feature PR merged, go". HOLD H2.

## Open decisions, defaults applied

D1 `ROCKET_TLS` in the container (nginx front only if that fails). D2 share the Synapse CA via `ensureTls(.harness/synapse/tls)`. D3 host port 8449, loopback. D4 env names `VAULTWARDEN_BASE_URL`, `VAULTWARDEN_PUBLIC_URL`, `VAULTWARDEN_HTTPS_PORT`, `VAULTWARDEN_DOWN_VOLUMES`. D5 `SIGNUPS_ALLOWED=false` with `SIGNUPS_DOMAINS_WHITELIST=p3.test`. D6 one account `qa-vault@p3.test`, generated password. D7 PBKDF2-SHA256, iterations read from the pinned clients source. D8 current registration shape first. D9 named volume `vaultwarden_harness_data`. D10 info log, no admin page, no icon downloads, no push. D11 `scripts/live/vaultwarden-bw-proof.mjs` plus an advisory workflow step. D12 version 0.6.17.

## E5 licence check (bw CLI)

- `@bitwarden/cli@2026.11.1` tarball: no licence file (only `package.json`, `README.md`, `build/`); the `license` field says `SEE LICENSE IN LICENSE.txt`.
- Tag matched with `git ls-remote --tags`: `cli-v2026.11.1`, `44e7e9727ca78de9ca3e9a7ecea1f187165c8ce1` (`apps/cli/package.json` at that tag reports version 2026.11.1).
- `apps/cli/LICENSE.txt` at that tag: HTTP 404 (also no `apps/cli/LICENSE`, `LICENSE.md`). The owner's ruling says to stop in that case.
- For the record only: the repository root `LICENSE.txt` at that tag says the default is GPL v3.0 and Bitwarden License code is only under `/bitwarden_license`. No decision is taken from it here.

## Known issues, found not fixed

- `docs: note the missing licence file in the bitwarden cli package` (the published tarball ships no `LICENSE.txt`).
- `chore: generalise the synapse tls helper`.
- `refactor: share the https get helper between adapters`.

### E5 ruling (owner, option 1)

Licence of record for `@bitwarden/cli@2026.11.1`: the root `LICENSE.txt` of `bitwarden/clients` at tag `cli-v2026.11.1` (commit `44e7e9727ca78de9ca3e9a7ecea1f187165c8ce1`), https://github.com/bitwarden/clients/blob/cli-v2026.11.1/LICENSE.txt . It sets GPL v3.0 as the default and reserves the Bitwarden License v1.0 for `/bitwarden_license`; `apps/cli` is outside that directory, so GPL-3.0 applies. Running `bw` as a dev-only verifier (npx at an exact version, never in `package.json`) is allowed.

## Phase 1.3 registration proof (R1 passed, no E4)

Route R1: a `node:crypto` implementation of the client flow, host side, against the harness-started skeleton (https, harness CA). Probe script not committed.

- Server contract read at `dani-garcia/vaultwarden` tag `1.37.5`: `src/api/identity.rs` (`send-verification-email`, `register/finish`) and `src/api/core/accounts.rs` (`RegisterData`, `set_kdf_data`, `unprocessable`). Without SMTP the verification token comes back in the body (a JSON string with `Accept: application/json`). The email in `register/finish` must equal the one used for the token. Both salts must equal the trimmed, lower-cased email and both kdf values must match.
- Client details read at `bitwarden/clients` tag `cli-v2026.11.1` (libs/common/src/key-management/master-password/services/master-password.service.ts, libs/legacy-crypto/src/services/legacy-compat-key.service.ts, default-key-generation.service.ts, models/kdf-config.ts): master key `PBKDF2-SHA256(password, salt = trimmed lower-cased email, iterations, 32 bytes)`; authentication hash `PBKDF2-SHA256(password = master key, salt = password, 1 iteration)` base64; stretch by HKDF-Expand SHA-256 (info `enc` and `mac`, 32 bytes each); user key 64 random bytes (AES-256-CBC-HMAC), wrapped as an EncString type 2; RSA 2048, public key SPKI base64, private key PKCS8 wrapped with the user key. Default PBKDF2 iterations 600000 (`kdf-config.ts` line 18, `PBKDF2KdfConfig.ITERATIONS`). A V2 (SDK) registration path exists behind a feature flag; Vaultwarden's V1 shape is what was proven.
- Where the prompt's memory was wrong: the authentication hash uses the master key as the PBKDF2 password and the master password as the salt (reversed in the prompt).
- Result with `bw` 2026.11.1: current shape registered with HTTP 200; `bw` login, unlock, sync, list, create item and get item all exit 0 and the item name round-trips; logout exit 0. Wrong password: exit 1, "Username or password is incorrect. Try again". Duplicate registration: HTTP 400, "Registration not allowed or user already exists". Old flat shape: also HTTP 200 on registration (not driven through `bw`).
- Environment note (ENVIRONMENT, not a product bug): in this sandbox `bw` fails with `ECONNRESET` on `/api/config` while proxy variables are set; with every proxy variable removed from its environment it works.
- Server log at info level, per login: lines `request`/`response` with method, route and status (`POST /identity/connect/token => 200 OK`, `GET /api/sync => 200 OK`). No user agent at this level.
