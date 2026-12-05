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
