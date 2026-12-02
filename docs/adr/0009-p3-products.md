# 0009. Add Synapse and OpenTodo as image-only P3 products

Number 0008 is reserved by the addendum in ADR 0006 for a possible `0008-p4-stack-split.md`, so this ADR is 0009.

- Status: Accepted (P3 reset plan v2; the owner approved Element X, OpenTodo and Artefact as the P3 apps)
- Date: 2026-12-02

## Context

P3 (mobile, Android emulator) needs two servers: a Matrix homeserver for Element X and an OpenTodo server for its Android
app. ADR 0006 and ADR 0007 set the pattern for image-only products: a harness-owned compose file, a digest-pinned official
image, an adapter that waits for health and seeds through the product's own API, and state under `.harness/<product>`.
Until now the harness had no mobile products, and the README said so.

## Decision

1. **Two image-only adapters, `synapse` and `opentodo`,** in a new `P3ProductId` group (`P3_PRODUCT_IDS`). `ProductId`
   includes them and `isForkProductId()` is false for them. `productRoot` is `.harness/<id>` (the P4 convention, D1).
2. **Official images, pinned by digest, no fork:** Synapse `v1.166.0` and OpenTodo `1.11.0` (see `docs/pins/p3.md`).
   `src/adapters/p3-pins.test.ts` is the guard.
3. **Loopback ports and a public address.** Synapse is `127.0.0.1:8008`, OpenTodo `127.0.0.1:8082` (container 8080). Host-side
   calls use `127.0.0.1`. An emulator reaches the host at `10.0.2.2`, so each product is told that address as its public one
   (`SYNAPSE_PUBLIC_BASEURL`, `OPENTODO_PUBLIC_URL`, both overridable). Synapse's `public_baseurl` must be that address for
   Element X; OpenTodo uses it for cookies and its origin check.
4. **Seeded users through official APIs.** Synapse: `qa-admin` (server admin), `qa-alice`, `qa-bob`, registered through the
   shared-secret admin API; alice and bob are logged out at once so they own zero devices. OpenTodo: the owner is the first
   account (setup token), two members join by owner invitation (sign-up stays closed), and each user gets one API token.
   Passwords are generated per run, 32 base64url characters.
5. **`seed.json` is the consumer contract.** `.harness/<id>/seed.json` (mode 0600) lists the users, passwords and tokens P3
   reads; `.harness/<id>/secrets.json` (0600) is the adapter's own state. Neither is deleted by a plain `down`, because P3's
   scan step reads them after `down`. `<ID>_DOWN_VOLUMES=1` removes volumes and both files. A second `up` on the same volume
   is idempotent: it creates no duplicate user and changes no password.
6. **Synapse data is a bind mount** (`.harness/synapse/data`), not a named volume. The config is generated once, then a
   second file (`qa-overrides.yaml`) is rewritten on every `up` with the shared secret, the public address, closed
   registration, raised rate limits, and an IPv4 listener (the generated one binds `::`, which fails without IPv6). Synapse
   accepts several `--config-path` files, so the generated file is never edited. `UID` and `GID` are set so the runner owns
   the files.
7. **No database access.** Synapse uses SQLite inside its data directory and OpenTodo embedded storage under `/data`.
   `ProductConfig.dbUrl` is the placeholder `none:<id>`; no pool is opened.

## Alternatives considered

- **Synapse with Postgres.** More moving parts and a slower start for no benefit to a mobile smoke test.
- **Admin-API login-as-user instead of shared-secret registration.** It needs an admin first, and shared-secret registration
  is the documented way to make one.
- **OpenTodo with `OPENTODO_ALLOW_SIGNUP=true`.** It would open sign-up and change the product's default security posture;
  invitations reach the same state with sign-up closed.

## Consequences

- P3 repins the harness after the release tag and runs `node scripts/up.mjs synapse` and `node scripts/up.mjs opentodo`.
- No existing consumer (P1, P2, P4, P5, P6) is affected: new ids, new env vars, new files only.
- The README no longer says that P3 is out of scope. This repository still has no emulator, APK or mobile test code.
- The OpenTodo server and Android app versions must stay in step; the pin moves only on the owner's decision.
