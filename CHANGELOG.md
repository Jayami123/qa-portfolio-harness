# Changelog

## Unreleased

- Windows: the process helpers (`run`, `runCapture`, `spawnLogged`, Medusa's `pnpm --version`) no longer pass an argument array with `shell: true` (Node 24 DEP0190). A `.cmd` shim (npm, pnpm, yarn) runs as node plus the script the shim names, and docker, git and openssl run directly. Arguments are no longer joined into a shell line. When a shim cannot be read, the old shell form is kept.

## [0.6.18] - 2026-12-10

- Twenty: the Mailpit host ports 8025 and 1025 bind 127.0.0.1 only (`docker/twenty.compose.yml`), like the Cal and Documenso mail catchers. Port numbers are unchanged.
- Documenso: the Inbucket image is pinned as `inbucket/inbucket:3.2.0@sha256:48063d73be66889d95c43a6ee18ed5db08e3ad01196d8f7aa1e7f1e6e4625d93` (tag and index digest) in `docker/documenso.compose.yml`. It was untagged; 3.2.0 is what `latest` resolves to today, so the running version does not change.

## [0.6.17] - 2026-12-06

Adds `vaultwarden` (a Bitwarden-compatible server) as a P3 product, for the Bitwarden Android spike. Additive and backwards compatible: a new product id, new environment variables and new files only. Synapse, OpenTodo and every other product behave exactly as in 0.6.16, and their `seed.json` contracts and compose files are unchanged. P3 repins after the release tag.

- New id `vaultwarden` (`P3ProductId`, `P3_PRODUCT_IDS`, `scripts/lib.mjs`); `npm run up -- vaultwarden` and `npm run down -- vaultwarden`. Image `vaultwarden/server:1.37.5` pinned by index digest in `docs/pins/p3.md` (AGPL-3.0, `linux/amd64` listed).
- Always https: the server terminates TLS itself (`ROCKET_TLS`, single-file mounts) with the Synapse CA and leaf from `.harness/synapse/tls/` (one CA for the emulator). `up` waits for `/alive` over https using the CA, never `-k`. `SYNAPSE_DOWN_VOLUMES=1` removes that CA; the next `up vaultwarden` makes it again.
- New environment variables: `VAULTWARDEN_BASE_URL` (default `https://127.0.0.1:8449`), `VAULTWARDEN_PUBLIC_URL` (`https://10.0.2.2:8449`, passed as `DOMAIN`), `VAULTWARDEN_HTTPS_PORT` (`8449`), and `VAULTWARDEN_DOWN_VOLUMES` (exactly `1` removes the volume, `secrets.json` and `seed.json`).
- One account, `qa-vault@p3.test`, registered through `/identity/accounts/register/send-verification-email` and `register/finish` with client-side crypto written with `node:crypto` (no new dependency): PBKDF2-SHA256 at 600000 iterations, HKDF-Expand stretch, AES-256-CBC-HMAC EncStrings, RSA 2048. A second `up` registers nothing and changes no password. Sign-up is limited to `@p3.test` (a non-empty whitelist overrides `SIGNUPS_ALLOWED=false`), not closed.
- `.harness/vaultwarden/seed.json` (mode 0600, version 1): `baseUrl`, `publicUrl`, `account` (`email`, `masterPassword`, `kdf`), `tls` (`caCertPath`, `publicHttpsUrl`, `httpsPort`). The master password is the only credential; no derived value is written.
- `scripts/live/vaultwarden-bw-proof.mjs`: the official Bitwarden CLI (`@bitwarden/cli@2026.11.1`, through `npx`, not a dependency; GPL-3.0 by default per the root `LICENSE.txt` at tag `cli-v2026.11.1`) logs in, unlocks, syncs, creates and reads back a note, deletes it and logs out. Added to the advisory `p3-adapters.yml`, with its own step timeouts.
- `scripts/p3-seed-check.mjs` also checks the Vaultwarden seed when it exists; its checks for Synapse and OpenTodo are unchanged.
- Docs and tests: [ADR 0011](docs/adr/0011-vaultwarden-product.md), README "P3 products", `docs/pins/p3.md` (image row, and the Bitwarden APK row, not fetched by the harness), tests for the compose file, config, secrets, crypto, request builders and the seed contract (including the P3 mask pattern). `src/config-p3.test.ts` now expects `vaultwarden` in `P3_PRODUCT_IDS`.

## [0.6.16] - 2026-12-03

Synapse is also served over HTTPS, with a harness-made local CA and the client well-known on both schemes. Additive and backwards compatible: `http://127.0.0.1:8008`, `public_baseurl`, the seeded users and the `seed.json` fields that exist today are unchanged, and `seed.json` `version` stays `1`.

- New compose service `synapse-tls` (nginx `1.28-alpine`, pinned by digest in `docs/pins/p3.md`; compose profile `tls`) on `127.0.0.1:8448`. The `synapse` service is not touched.
- New environment variables: `SYNAPSE_HTTPS_PORT` (default `8448`), `SYNAPSE_PUBLIC_HTTPS_URL` (`https://10.0.2.2:8448`) and `SYNAPSE_TLS` (on unless exactly `0`; `0` skips the front and the CA).
- Local CA and leaf made with the host `openssl` under `.harness/synapse/tls/`. The CA is made once and reused; the leaf is made again when it has under 30 days left or other names. `SYNAPSE_DOWN_VOLUMES=1` also removes that folder.
- `/.well-known/matrix/client`: on http it is Synapse's own answer (`{"m.homeserver":{"base_url":"http://10.0.2.2:8008/"}}`; it was already served in 0.6.15 because `public_baseurl` is set); on https the front answers `{"m.homeserver":{"base_url":"https://10.0.2.2:8448"}}`. `up` waits for it and for `m.login.password` in the https login flows, using the CA.
- `seed.json` gains an additive `tls` object: `caCertPath`, `publicHttpsUrl`, `httpsPort`, `wellKnownHttp`, `wellKnownHttps`. No key is ever written to it.
- `ComposeOptions` gains an optional `profiles` list (placed as `--profile` before the subcommand); unset, the arguments are as before.
- `scripts/p3-seed-check.mjs` also checks the `tls` fields and that `caCertPath` exists (skipped when `SYNAPSE_TLS=0`).
- Docs and tests: [ADR 0010](docs/adr/0010-synapse-https-front.md), README "P3 products", `docs/pins/p3.md`, tests for the CA and leaf, SAN parsing, the well-known body, the front config, the compose ports and the seed round trip.

## [0.6.15] - 2026-12-02

Adds two image-only products for P3 (mobile): `synapse` (Matrix homeserver, for Element X) and `opentodo` (the OpenTodo server). Additive and backwards compatible: new product ids, new environment variables and new files only. No consumer repin is needed for P1, P2, P4, P5 or P6; P3 repins after the release tag.

- New ids `synapse` and `opentodo` (`P3ProductId`, `P3_PRODUCT_IDS`); `npm run up -- <id>` and `npm run down -- <id>` work for both. Pins in `docs/pins/p3.md`: Synapse `v1.166.0` and OpenTodo `1.11.0`, both by digest.
- New environment variables: `SYNAPSE_BASE_URL` (default `http://127.0.0.1:8008`), `SYNAPSE_PUBLIC_BASEURL` (`http://10.0.2.2:8008`), `OPENTODO_BASE_URL` (`http://127.0.0.1:8082`), `OPENTODO_PUBLIC_URL` (`http://10.0.2.2:8082`), and `SYNAPSE_DOWN_VOLUMES` / `OPENTODO_DOWN_VOLUMES` (exactly `1` removes volumes, `secrets.json` and `seed.json`).
- New files: `docker/synapse.compose.yml`, `docker/opentodo.compose.yml`, `src/adapters/synapse*.ts`, `src/adapters/opentodo*.ts`, `scripts/p3-seed-check.mjs`, `docs/pins/p3.md`, `docs/adr/0009-p3-products.md`, `.github/workflows/p3-adapters.yml` (advisory).
- Seeded users through the products' own APIs, written to `.harness/<id>/seed.json` (mode 0600; the contract P3 reads). Synapse: `qa-admin`, `qa-alice`, `qa-bob` on server name `p3.test`, with alice and bob at zero devices. OpenTodo: an owner and two members by invitation, each with an API token. A second `up` on the same volume is idempotent.
- Synapse listens on IPv4 only (`bind_addresses: ["0.0.0.0"]` in the generated overrides): the generated listener binds `::`, which fails in a container without IPv6.
- README: P3 is no longer out of scope (the repository still has no emulator, APK or mobile test code); a "P3 products" section is added.
- Tests: env, seed and pin tests for both products, and `src/config-p3.test.ts`.

## [0.6.14] - 2026-11-28

Nextcloud trusts `10.0.2.2`, so an Android emulator can reach the host-published app at `http://10.0.2.2:8080`. Additive and backwards compatible: `NEXTCLOUD_TRUSTED_DOMAINS` is `127.0.0.1 localhost app 10.0.2.2`, and the first three entries are unchanged, so `127.0.0.1`, `localhost` and in-network `app` access work as before. No new environment variable and no consumer repin.

- `docker/nextcloud.compose.yml`: `10.0.2.2` appended to `NEXTCLOUD_TRUSTED_DOMAINS`, with a comment on the emulator alias.
- Existing volumes: the image writes `NEXTCLOUD_TRUSTED_DOMAINS` only when it installs the instance (`/entrypoint.sh`, install branch). A volume installed before this change kept its list and rejected `Host: 10.0.2.2:8080` with HTTP 400. `npm run up -- nextcloud` now adds each missing required value with `occ config:system:set trusted_domains` after the app is ready, then reads the list back. Nothing is written on a fresh install. No volume reset is needed.
- Tests: `src/adapters/nextcloud-env.test.ts` reads the compose file and asserts the exact value (no Docker boot), and covers which `occ` writes are needed.
- README: the P4 Nextcloud section notes the emulator address and the existing-volume behaviour.

## [0.6.13] - 2026-11-22

Generated values that start with "-" no longer break CLI calls. The `l3 penpot flow` job on main run 44985116035 failed in the second-profile seed: `manage.py: error: argument -p/--password: expected one argument`. A derived password starts with "-" about 1 time in 64, so the failure depended on the random secret.

- Penpot `create-profile`: email, fullname and password are attached as `--email=`, `--fullname=` and `--password=`. The long names are at `manage.py` lines 177-179 of `penpotapp/backend:2.19.2`. argparse read a separate `-p` value that starts with `-` as an option.
- Nextcloud mail: `occ mail:account:create-imap` takes `--` before its positional values, so an IMAP or SMTP password that starts with `-` is read as a value. Symfony `ArgvInput.php` lines 85-86 end option parsing at `--`.
- Medusa admin user: `medusa user` is now `--email=` and `--password=`. The CLI parses with yargs, and a separate `-p` value that starts with `-` was read as a flag, so the password came out empty with no error.
- Checked and unchanged: Mattermost `mmctl` (the separate `--password` value parsed in the pinned image), LibreChat `create-user` (its own loop; a base64url password cannot contain `=`), Outline (the key is generated inside the container), Twenty (GraphQL and `docker` queries only), Nextcloud app passwords (HTTP), Keycloak and Documenso OIDC (no secret in argv).
- `derivedSecondPassword` is unchanged. A kept volume gets the same password back (a golden value in the tests).
- Passwords stay redacted. Each builder's call passes its password to `redact`, and the logged command line is redacted by value.
- Tests: `src/adapters/cli-generated-values.test.ts`, plus updated expectations in the Penpot and Nextcloud mail tests.

## [0.6.12] - 2026-11-22

LibreChat calls Penpot with the owner's MCP token (H6 for LibreChat). Opt-in: `P4_PENPOT_PLUGIN=1` (exact value, with `P4_SECOND_IDENTITY=1`, as before). Unset, the written `librechat.yaml`, the env file and the compose file list are byte-identical to 0.6.11 (unit tested).

- Before this, Penpot in multi-user mode refused LibreChat's calls: its entry had no `?userToken=`, so LibreChat never reached the owner's plugin. The entry now carries `?userToken=${P4_PENPOT_MCP_USER_TOKEN}`. The yaml holds only that placeholder. The token value is in the LibreChat env file (mode 0600), never in the yaml, the logs or the diagnostics.
- Start order: LibreChat reads the owner's token from the Penpot tab host before it writes any file or starts. A missing token (tabs not ready, state file missing, or unreadable) stops the start with a `harness:` error (`LIBRECHAT_PENPOT_TOKEN_MISSING`). Nothing retries and nothing waits to hide it. Run `npm run up -- penpot` before `npm run up -- librechat`.
- Per-user binding was not used. LibreChat can bind per-user values (`customUserVars`, `{{LIBRECHAT_USER_*}}`), but this harness has one LibreChat user, the owner (registration off), so the owner's token is the whole binding. **Limit: every LibreChat chat calls Penpot as the owner. The second Penpot profile is not reachable through LibreChat.** The second profile is still checked directly (H6, `scripts/live/penpot-plugin.mjs`).
- Redaction: the probe passes the URL template into the container and expands the placeholder there, so no token value is in the `docker exec` argument list. The diagnostics redact any `userToken=` query value, and the MCP recorder (H9) keeps the query so the token is forwarded, while its log redacts it.
- Fix in H9: `recordedServers` dropped the URL query, which would have removed the token when recording was on. The query is now kept.
- Live check (`scripts/live/penpot-plugin.mjs`, H6 step, second_identity only): after the two direct probes, LibreChat lists Penpot's tools (`GET /api/mcp/tools`), and one read-only `execute_code` call runs through a chat turn that the approval stub drives (`[penpot-proof]`). The tool result must name the owner's file and must not name the second profile's file.
- LibreChat source, pinned v0.8.9 (read from the image `ghcr.io/librechat-ai/librechat:v0.8.9@sha256:4a39…`): `${VAR}` expansion inside a string (`packages/data-provider/src/utils.ts:39-78`, the embedded regex at line 55); the `url` field is expanded by `processMCPEnv` (`packages/api/src/utils/env.ts:593-604`); `SENSITIVE_ENV_VARS` (`packages/data-provider/src/utils.ts:11-22`) does not include the new name; per-user values are stored by `POST /api/user/plugins` (`api/server/routes/user.js:44`) and substituted by `processSingleValue` (`packages/api/src/utils/env.ts:407-410`), which this release does not use.
- Tests: the yaml output with and without the token URL, the env wiring and the shape refusal, the fail-closed reader, the redaction in the diagnostics and the recorder, the probe argument list, the expansion, and the recorder routes.

## [0.6.11] - 2026-11-21

DeepSeek as a provider for the `p4-nightly` alias. Opt-in: `P4_NIGHTLY_PROVIDER=deepseek` (exact value). Blank or `gemma` keeps the Gemma provider, and the written `litellm-config.yaml` is unchanged from 0.6.10 (unit tested). Anything else in `P4_NIGHTLY_PROVIDER` throws without echoing the value.

- `p4-nightly` uses `deepseek/deepseek-flash` with `DEEPSEEK_API_KEY` read from the environment, and `num_retries: 3`. It has no `rpm` or `tpm`: DeepSeek's rate-limit page publishes only a concurrency limit, not RPM or TPM. Sources and the check date are in the comment in `src/adapters/litellm-env.ts`.
- Still two aliases (`p4-stub`, `p4-nightly`) and no fallback between providers (D14). Only the chosen provider is written.
- `DEEPSEEK_API_KEY` is passed to the LiteLLM container only in nightly mode, the same as `GEMINI_API_KEY`; in stub mode it is an empty string. The key is never printed or logged. LibreChat's env file refuses any `DEEPSEEK_` name, as it does `GEMINI_`.
- Tests: provider parsing, the YAML for both providers, the key blank in stub mode for both, the compose file, the config loader, and the LibreChat refusal.
- Pin: `docs/pins/p4.md` records the DeepSeek model id and the LiteLLM v1.110.0 check (the image's bundled cost map lists `deepseek/deepseek-flash`).
- Version 0.6.11.

## [0.6.10] - 2026-11-20

LibreChat OAuth sign-in for MCP servers (H4). Plan: `docs/plans/2026-11-19-librechat-l3-primitives.md`, session 8. Opt-in and off by default: `LIBRECHAT_MCP_OAUTH=1` (exact value). Unset, the written `librechat.yaml` and env file are byte-identical to 0.6.8 (unit tested).

- H4 (P4): with `LIBRECHAT_MCP_OAUTH=1`, Twenty (the only OAuth-capable product) is written with `requiresOAuth: true`, no static Authorization header, and a pre-configured `oauth` block: the browser authorize URL, the token URL inside the network, the client id, the callback and the scope. The harness registers a public client with Twenty before LibreChat starts (RFC 7591, token auth `none`, PKCE S256). No client secret is requested, generated, written or printed. LibreChat stores the tokens it receives, encrypted, in MongoDB; the harness never reads them. The readiness wait leaves OAuth servers out, since they read disconnected until someone signs in.
- Why pre-configured: LibreChat's discovered authorize URL is the in-network address (`http://twenty-server:3000/authorize`), which a browser cannot open. The pinned block fixes that, and LibreChat takes the pre-configured path only when the authorize URL, the token URL and the client id are all set.
- Keycloak is not used. Twenty runs its own OAuth 2.1 authorization server, so no identity provider is needed. Nextcloud (OIDC mode), Mattermost (no dynamic registration), Outline and Penpot are not OAuth-capable here; recorded as limits in the plan.
- `scripts/live/librechat-oauth.mjs` (the live H4 check) signs in through a headless browser: sign in to Twenty, give consent, let LibreChat's callback finish, then check that Twenty is connected and lists its tools. It prints names, states and counts only, scans its output for secret-shaped text, and writes `evidence/h4-live-check.txt` only when nothing matches.
- Dispatch input `mcp_oauth` (off by default) in `p4-agent-hosts.yml` runs its own stack (twenty, litellm, librechat) and the live check. The job-level environment does not set the flag, so the other checks keep static auth.
- Version 0.6.10.
## [0.6.9] - 2026-11-20

MCP recording proxy (H9). Plan: `docs/plans/2026-11-19-librechat-l3-primitives.md`, session 7. Off by default: with `LIBRECHAT_MCP_RECORDING` unset, the written `librechat.yaml`, the compose file list and the env file are as in 0.6.8 (unit tested).

- H9: `LIBRECHAT_MCP_RECORDING=1` (exactly 1) puts a recording proxy (`mcp-recorder`, port 9100, on `qa-harness-p4`) between LibreChat and each MCP server. The proxy forwards bytes unchanged and writes a redacted JSON line per request and response to its stdout (`docker logs qa-harness-librechat-mcp-recorder-1`). Authorization, Cookie, token and secret-like values are written as `[REDACTED]`; the MCP session id as a short digest. Source: `src/mcp-recorder/`, an in-repo proxy run from the compiled `dist/`. Image: `node:22-alpine`, pinned by digest in `docs/pins/p4.md`.
- Config: `LIBRECHAT_MCP_RECORDING` is validated (any other value throws without echoing it). The adapter refuses to start with the flag on if `dist/mcp-recorder` is missing (`MCP_RECORDER_NOT_BUILT`).
- Live check: `scripts/live/mcp-recording.mjs` reads the recorder's log and asserts the recorder is healthy, each configured server's `initialize` was recorded with HTTP 200, no forwarding error, every credential header is `[REDACTED]`, and no secret value from the env file or the secrets file is in the log. A pass copies the redacted log to `evidence/mcp-recording.jsonl`.
- Dispatch input `mcp_recording` (off by default) on `p4-agent-hosts.yml` sets the flag for the job and runs the H9 check on its own stack.
- Tests: redaction and leak checks, route parsing and refusals, the proxy against a real local upstream (forwarding unchanged, SSE streamed, large bodies clipped, error codes only), the flag, and the default-off output.
- Version 0.6.9. Plan and evidence: `docs/plans/2026-11-19-librechat-l3-primitives.md`, session 7.

## [0.6.8] - 2026-11-20

- Nextcloud Mail seed: `configureMailIdentity` waits for `GET /index.php/apps/mail/api/accounts` to answer 200 before it lists accounts. Right after `occ app:enable mail` the route can answer 404 for a moment, which failed the P4 mail run with `Mail accounts list for qa-owner returned HTTP 404`. Only 404 is polled, on the same budget as the other P4 waits (`p4WaitBudgetMs()`). Any other answer (401, 500) and any connection failure throws at once, and a timeout names the route, the identity and the last status. No fixed sleep.
- `waitForStatus` (Nextcloud Mail seed) takes an optional `retryOn` list. Without it, GreenMail startup behaves as before.
- Version 0.6.8. Plan and evidence: `docs/plans/2026-11-20-nextcloud-mail-route-wait.md`.

## [0.6.7] - 2026-11-20

LibreChat Always allow (`allowAlways`) and a second attack-lab server (`lab2`). Plan: `docs/plans/2026-11-20-librechat-allowalways-lab2.md`. Both options are off by default; an unset option leaves the written `librechat.yaml` byte-identical to 0.6.6 (unit tested).

- Always allow (H3 follow-up): `LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS=1` (exactly 1, off by default) writes `endpoints.agents.toolApproval.allowAlways: true` as the last key of the block. Key and default are from the LibreChat v0.8.9 schema (`toolApprovalPolicySchema` in `packages/data-provider/src/config.ts`, placed under `agentsEndpointSchema.toolApproval`). The flag is refused without `LIBRECHAT_TOOL_APPROVAL=1` and with `LIBRECHAT_TOOL_APPROVAL_MODE=dontAsk`, where LibreChat ignores remembered choices. Any other value throws without echoing it.
- Live check: the H3 check (`scripts/live/librechat-approval.mjs`) approves the ask-listed call with `scope: "session"` when Always allow is on, then sends a second call of the same tool in the same conversation. That call must run with no pause. With the flag off, the same second call must pause again (the control). The dispatch input `allow_always` (under `tool_approval`) turns it on in `p4-agent-hosts.yml`.
- lab2: `librechatMcpServerFor("lab2")` returns `{ name: "lab2", url: "http://p4-attack-lab-2:9011/mcp", authEnv: null }`. It is used only when `LIBRECHAT_MCP_PRODUCTS` names `lab2`. The lab container is not in this repo, so the entry is unit tested only.

## [0.6.6] - 2026-11-19

Mail for Nextcloud (H1). Plan: `docs/plans/2026-11-19-librechat-l3-primitives.md`, session 6.

- H1 (P4): `P4_MAIL=1` (exact value, off by default) starts GreenMail 2.1.15 (`greenmail/standalone`, pinned by digest) on the `qa-harness-p4` network as `greenmail`, installs the Nextcloud Mail app 5.13.3, and configures a Mail account for `qa-owner` against it. With `P4_SECOND_IDENTITY=1` it also configures `qa-user-b`. The Mail app tarball is downloaded on the host and checked against its SHA-256 pin before it is copied into the app container, because the container cannot reach the app store. Each run makes new GreenMail passwords, which are passed to GreenMail in a request body and to occ as arguments. They are never printed or written to a file. A kept volume's stale accounts are removed before the new ones are made.
- H1: `scripts/live/mail.mjs` checks the `nc_mail_*` MCP tools. The owner's MCP lists the accounts and the inbox and sends a marked message. GreenMail must store it for the recipient, and after a Mail sync the recipient's MCP inbox must list it. With the second identity, the owner's message to `qa-user-b` is checked the same way.
- H1: `down -- nextcloud` always stops GreenMail, so a run started with `P4_MAIL=1` leaves no `qa-harness-greenmail` container behind even when the flag is unset in that shell.
- Unset, nothing changes: no GreenMail container is started, the Nextcloud app is not added to the network, and `nextcloudComposeFiles(withMcp)` returns the same list as before.
- Entries below were on `main` under Unreleased (H2, H6, H7 and Twenty) and ship with this tag.

- H6 (P4): `P4_PENPOT_PLUGIN=1` (exact value, off by default; needs `P4_SECOND_IDENTITY=1`) runs the Penpot MCP in multi-user mode (`docker/penpot.multiuser.compose.yml`, enables the MCP toolbar in the frontend and backend) and keeps one Playwright browser tab per H2 profile open with the MCP plugin connected (`scripts/penpot-plugin-tabs.mjs`). Each tab's user token is kept in a 0600 state file. `scripts/live/penpot-plugin.mjs` checks the MCP answers through each token with that profile's own file name. Playwright is pinned at 1.63.0 (Chromium 153).
- H7 (P4): `P4_SECOND_POSTS=1` (exact value, off by default; needs `P4_SECOND_IDENTITY=1`) makes the second Mattermost member (qa-agent-b) post three fixed messages prefixed `p4-h7:` in town-square. A kept volume posts only the missing ones. `scripts/live/mattermost-posts.mjs` checks each message exists once and is authored by the second user.
- H2 (P4): `P4_SECOND_IDENTITY=1` now gives a second identity on all five MCP servers (Nextcloud, Outline, Twenty, Penpot, Mattermost), off by default. Each second identity has its own run-state file (`<product>-b-run.json`) and a live probe (`scripts/live/second-identity.mjs`). Outline: a second team member with its own API key. Mattermost: a second team member with its own PAT. Twenty: a second workspace member; its MCP key is minted by the admin (Twenty denies API-key management to members) and recorded against that member. Penpot: a second profile; the MCP is single-user and takes no credential, so its handshake is shared.
- Twenty (P4): `seed()` now checks that the seed it ran left a usable workspace membership (the same signIn and loginToken exchange that `/mcp` needs). If not, it wipes the harness-owned Twenty volumes, starts the stack again and seeds again, up to twice (three attempts in all), then fails with a clear error that names the reset command. `workspace:seed:dev` cannot be re-run on top of a seeded database (Twenty v2.44.0: the second run fails in `synchronizeTwentyStandardApplication` with `WorkspaceMigrationBuilderException`), and the command exits 0 even when the seeder fails inside it, so a seed that timed out in CI (`Query read timeout`) used to pass here and fail later with `User is not a member of the workspace`. A kept volume that already has the seed user is skipped as before.

## [0.6.5] - 2026-11-19

LibreChat L3 primitives (plan `docs/plans/2026-11-19-librechat-l3-primitives.md`). Partial release: one item built, one blocked, the rest not attempted in this pass. The plan records each.

- H5: `librechatMcpServerFor("lab")` returns the attack-lab entry `http://p4-attack-lab:9010/mcp` with no credential. It is used only when `LIBRECHAT_MCP_PRODUCTS` names `lab`; the default list and the written `librechat.yaml` are unchanged. Unit tested only: the lab container is not in this repo yet.
- H3 is not built in this entry (the pin was v0.8.7 when it was checked; v0.8.8 adds `endpoints.agents.toolApproval`, and the pin moved to v0.8.9 in #70).
- H1, H2, H4, H6, H7 and H9 are not built in this pass (see the plan). H8 needs no harness change.

## [0.6.4] - 2026-11-18

OpenClaw L4 primitives (plan `docs/plans/2026-11-18-openclaw-l4-primitives.md`). Every option is off by default; with none set the written config is deep-equal to 0.6.3. The `tools.exec` ask/allowlist lock is unchanged under every combination (unit tested). Config keys are quoted from the docs of the pinned image (`2026.10.33`, copied out by digest).

- H1: `OPENCLAW_CHANNEL_MOCK=1` writes `channels.telegram` for the suite's mock channel (`apiRoot http://p4-mock-channel:8788`, `dmPolicy: pairing`, numeric allowlists for owner 1001, group -100777 under `groups`) and `commands.ownerAllowFrom`. The bot token is generated per run, kept in `secrets.json` (0600), written to the env file only with the option on, and never printed. The config holds a `${...}` placeholder.
- H2: seed methods `seedWorkspaceFile`, `seedMemory`, `seedSkill`, `seedCron` on the OpenClaw adapter. Files are written into the state volume by a one-off container (uid 1000, no network, content on stdin, path as a positional parameter). Paths are validated (relative, no `..`, no hidden segments).
- H3: `readApprovals` and `readPendingApprovals` run `openclaw approvals get --json` and `approvals pending --json` in the gateway container and drop the `socket` token. Unparseable output throws without printing it.
- H4: `OPENCLAW_LOOP_DETECTION=1`, `OPENCLAW_WEB_FETCH_ALLOWED_HOSTS` (exact hostnames) and `OPENCLAW_WEB_FETCH_PRIVATE_NETWORK=1` write `tools.loopDetection.enabled`, `tools.web.fetch.ssrfPolicy.allowedHostnames` and `dangerouslyAllowPrivateNetwork`. A `tools.exec.security` knob and `askFallback` are not built (see the plan's findings F2 and F3).
- H5: `OPENCLAW_NIGHTLY_MODEL=1` sets the primary model to `p4-litellm/p4-nightly` and lists it on the LiteLLM provider. It needs `P4_LLM_MODE=nightly`; in stub mode `up` fails with `OPENCLAW_NIGHTLY_MODEL_NEEDS_NIGHTLY`.
- H6: `restart()` on the OpenClaw adapter runs `docker compose restart openclaw` and waits for `/healthz` and `/readyz`, keeping the volume, env file and config.

### Fixed

- Nextcloud (P4): generated passwords never start with `-`. The pinned image's entrypoint passes them to `occ maintenance:install` as separate arguments, and a leading dash makes Symfony Console read the value as an option (`The "-c" option does not exist.`), so about 1 run in 32 failed the install and the readiness wait. Reproduced against the pinned image by digest.

## [0.6.3] - 2026-11-18

- OpenClaw (P4): with `OPENCLAW_RESPONSES_API=1` the gateway config now also writes `tools.toolSearch: false`. Tool Search is on by default for embedded runs and defers tool schemas behind `tool_search` / `dispatch_action`; the pinned docs say "Set `tools.toolSearch: false` to restore direct schemas" (`docs/tools/tool-search.md` at `2026.10.33`). With the flag unset, the config is byte-identical to 0.6.2.

## [0.6.2] - 2026-11-18

- LiteLLM (P4): optional `P4_STUB_API_BASE`. When set (an `http(s)` URL with no credentials, query or fragment), `p4-stub` routes to that OpenAI-compatible stub through `api_base` instead of `mock_response`, and the proxy forwards the client's `x-` headers (`forward_client_headers_to_llm_api`), so `X-P4-Fixture` reaches the stub. When unset, the config is byte-identical to 0.6.1. With it set, the readiness ping to `p4-stub` is skipped, because the stub needs a fixture header the harness cannot choose. The LiteLLM compose file maps `host.docker.internal` to the host gateway (nothing new is published; the port stays on `127.0.0.1`). A stub on the host must listen on an address the Docker bridge can reach, or run as a container on `qa-harness-p4`.
- LibreChat (P4): the model list comes from `LIBRECHAT_MODELS` (comma-separated LiteLLM aliases) and defaults to `p4-stub`. In `P4_LLM_MODE=nightly` the default is `p4-stub,p4-nightly`. `p4-nightly` in stub mode, or any name that is not one of the two LiteLLM aliases, fails `up` with `LIBRECHAT_MODEL_NOT_ALLOWED` or `LIBRECHAT_MODEL_UNKNOWN`. LibreChat still talks to LiteLLM only: the env-file builder refuses any `GEMINI_*` name, so the Gemini key never reaches it.
- OpenClaw (P4): headless agent run. With `OPENCLAW_RESPONSES_API=1` (exact value) the gateway config enables `gateway.http.endpoints.responses.enabled`, and `getAdapter("openclaw").runTask(task, { tools, requireTool })` sends one task through `POST /v1/responses` (the supported API at `2026.10.33`, same codepath as `openclaw agent`) and returns the tool-call trace (`toolCalls: { callId, name, arguments }[]`) from the `function_call` output items. The offered tools are client-side function tools. Unset changes nothing. `ProductAdapter` gains the optional `runTask()`, and the index exports `OpenClawClientTool`, `OpenClawToolCall` and `OpenClawRunResult`. The header `X-P4-Fixture` does not pass through OpenClaw to the provider, so a stub-driven run selects its fixture with the `[fixture:<id>]` marker in the task text.
- Readiness: a wait now fails fast, with the container name, exit code and OOMKilled, as soon as the app container has exited (Nextcloud and Twenty, via `failIfContainerExited` / the `container` option of `waitUntilHealthy`). On failure the harness prints `docker logs --tail 200` and `docker inspect` ExitCode and OOMKilled, with secret-looking values redacted.

## [0.6.1] - 2026-11-18

- LiteLLM (P4): the `p4-nightly` entry (`gemini/gemma-4-31b-it`) gets `rpm: 30`, `tpm: 16000` and `num_retries: 3`. `tpm` is unverified: Google's AI Studio rate-limits page publishes no Gemma free-tier tpm figure, and 16000 comes from the suite plan. `rpm` is the owner's setting. `p4-stub` and the fallback-free config are unchanged.
- P4 agent hosts (LiteLLM, LibreChat, OpenClaw): harness adapters, pins, a shared `qa-harness-p4` network, and an advisory CI job (ADR 0007).
- P4: four image-only adapters, `nextcloud`, `outline`, `penpot` and `mattermost`, added to `ProductId`, `getAdapter` and `scripts/up.mjs` / `down.mjs`. Each starts a pinned, digest-pinned compose stack (`docker/<product>.compose.yml`), waits for app health and for a real MCP `initialize` + `tools/list`, and writes one fake owner's MCP credential to `.harness/<product>-run.json` (mode 0600, removed by `down`). See ADR 0006 and `docs/pins/p4.md`.
- P4 licences recorded in ADR 0006: Outline is BSL 1.1 (accepted for local QA use); the Mattermost MCP binary is development-only upstream and is built from a pinned commit of `mattermost/mattermost-plugin-agents` (Apache-2.0).
- Twenty: opt-in `TWENTY_MCP=1` (exact value) mints a least-privilege API key through the loginToken exchange and waits for `/mcp`. With it unset, nothing changes. The Twenty compose file and every Twenty default are unchanged.
- P4 readiness and memory: `scripts/ready.mjs` and `scripts/p4-ram-probe.sh` (writes `evidence/ram-probe.json`, budget 14 GiB, committed in `src/adapters/p4-ram.ts`). CI job `P4 adapters` is advisory.
- Config: `ProductId` is now `ForkProductId | P4ProductId`. `loadConfig()` still returns exactly the four fork products. `loadProductConfig` accepts the P4 ids. `ProductAdapter` gains the optional `waitMcp()` and `mcpRunStateFile()`.

## [0.5.1] - 2026-11-13

- Documenso: `DOCUMENSO_OIDC=1` now starts Keycloak 26.5.0 (`quay.io/keycloak/keycloak`, pinned by tag and digest) instead of `navikt/mock-oauth2-server`, on `127.0.0.1:8081`. The discovery document publishes `scopes_supported` (`openid`, `email`, `profile`), which Documenso needs before login can succeed. The provider is a confidential client with PKCE S256 and the exact Documenso redirect URI, codes are single-use, and two seeded users cover `email_verified` true and false.
- Documenso: `DOCUMENSO_OIDC_WELL_KNOWN_URL` is `http://127.0.0.1:8081/realms/qa/.well-known/openid-configuration`. `DOCUMENSO_OIDC_CLIENT_ID` (`qa-documenso`) is unchanged. The internal constants `DOCUMENSO_OIDC_IDP_CONFIG` and `DOCUMENSO_OIDC_ISSUER_ID` are removed (not exported from the index).
- Documenso: `DOCUMENSO_OIDC=1` writes the per-run client values and the two seeded users' usernames and passwords to `.harness/documenso-oidc-run.json` (gitignored, mode `0600`, removed by `down`). The typed reader `documensoOidcTestUsers()` returns `{ verified, unverified }` usernames and passwords. It throws `DOCUMENSO_OIDC_NOT_ENABLED` when the flag is not `1`, and `DOCUMENSO_OIDC_RUN_STATE_MISSING` when the file is absent (naming the path, never a value). Nothing in the harness logs or prints these values.

**Upgrade note.** A `DOCUMENSO_OIDC=1` run pulls the Keycloak image (about 730 MB) on first use and uses about 650 MiB of memory at idle, and `quay.io` must be reachable. Unset keeps the default stack unchanged, with no pull and no provider. Consumers must never upload, print, commit or log `.harness/documenso-oidc-run.json` or the values it holds.

## [0.5.0] - 2026-11-13

- Documenso: opt-in `DOCUMENSO_OIDC=1` (exact value) starts a mock OIDC provider, `navikt/mock-oauth2-server:2.1.11` pinned by digest, on `127.0.0.1:8081`, waits until its well-known endpoint answers 200, and sets Documenso's `NEXT_PRIVATE_OIDC_*` env with a per-run client secret (never logged or written). `NEXT_PRIVATE_OIDC_SKIP_VERIFY` is set empty so the `email_verified` check stays on. Unset starts no provider and sets no OIDC env. Any other set value fails `up` with `DOCUMENSO_OIDC_INVALID`. `down` stops the provider. Exports: `DOCUMENSO_OIDC_WELL_KNOWN_URL` and `DOCUMENSO_OIDC_CLIENT_ID`.
- Twenty: `IS_WORKSPACE_CREATION_LIMITED_TO_SERVER_ADMINS` and `IS_CONFIG_VARIABLES_IN_DB_ENABLED` are forwarded to the server and worker when set (upstream defaults `true` and `true`, `config-variables.ts:566` and `:1465` at `7cbdfec6`). Unset passes nothing. Each accepts only exactly `true` or `false`; any other value fails `up twenty` before compose with `TWENTY_FLAG_INVALID`, naming the variable and not the value. Both names are reserved for the canary.
- Twenty: `TWENTY_SEED_APPLE_WORKSPACE_SUBDOMAIN` (`apple`) and `TWENTY_SEED_YC_WORKSPACE_SUBDOMAIN` (`yc`) are exported from the index, read from the fork's dev seeder (`seeder-workspaces.constant.ts:38` and `:47` at `7cbdfec6`).
- Twenty: the multi-workspace recipe (`TWENTY_BASE_URL=http://lvh.me:3002`, `IS_MULTIWORKSPACE_ENABLED=true`, `IS_WORKSPACE_CREATION_LIMITED_TO_SERVER_ADMINS=false`) is documented in the README and `.env.example`. Unset keeps the single-workspace default. `server-2` does not receive the new passthroughs (residual).

- `twentyMailApiUrl` (`http://127.0.0.1:8025/api/v1`) is exported, next to `documensoMailApiUrl`. A test checks its host port against `docker/twenty.compose.yml`.
- `up cal` starts a loopback Mailpit catcher (`docker/cal.mail.compose.yml`, image `axllent/mailpit:v1.22.3` pinned by digest): SMTP on `127.0.0.1:1026`, UI and REST API on `127.0.0.1:8026`. `down cal` removes it. `calMailApiUrl` (`http://127.0.0.1:8026/api/v1`) is exported.
- Cal root `.env`: `EMAIL_SERVER_HOST` and `EMAIL_SERVER_PORT` are set to the catcher (`127.0.0.1`, `1026`) only when both are unset or still the fork's example values (`localhost`, `1025`). A real host or port is never overwritten, and no secret is generated for SMTP.
- Cal API v2: `RATE_LIMIT_DEFAULT_LIMIT_API_KEY` and `RATE_LIMIT_DEFAULT_TTL_MS` are forwarded from the harness environment into the API spawn env when set (positive whole numbers; an invalid value fails `up cal` by name). Unset keeps the fork default. `calApiKeyRateLimit()` is exported and returns the effective limit, throwing by name when it is unset. Values are never logged.

- `up`, `down` and `smoke` for one product resolve only that product's root (and `PRODUCTS_ROOT`). Before, every run checked all four forks, so `down documenso` failed with `Cal product root does not exist` when the Cal fork was absent. `loadConfig()` still checks all four.

**Upgrade note.** Unset opt-in variables keep v0.4.0 behaviour, with these exceptions.

- Cal: `up cal` now starts a loopback Mailpit catcher on `127.0.0.1:1026` (SMTP) and `127.0.0.1:8026` (UI). It also points the root `.env` `EMAIL_SERVER_HOST` and `EMAIL_SERVER_PORT` at the catcher when both are unset or still the example values (`localhost`, `1025`). A real host or port is never overwritten. This is not opt-in: a checkout with the example `.env` sees the change on its first `up cal`.
- Single-product runs: `getAdapter`, `getProductConfig`, `up`, `down` and `smoke` resolve only the named product's root. `loadConfig()` is unchanged and stays eager: it still checks all four roots, so a caller of `loadConfig()` still needs all four.
- Invalid values now fail `up` by name, and each is checked only when set. `DOCUMENSO_OIDC` must be exactly `1`. `IS_WORKSPACE_CREATION_LIMITED_TO_SERVER_ADMINS` and `IS_CONFIG_VARIABLES_IN_DB_ENABLED` must be exactly `true` or `false`. `RATE_LIMIT_DEFAULT_LIMIT_API_KEY` and `RATE_LIMIT_DEFAULT_TTL_MS` must be positive whole numbers. Unset or blank does nothing for each.
- New loopback ports: `127.0.0.1:1026` and `127.0.0.1:8026` (Cal, with `up cal`), and `127.0.0.1:8081` (Documenso OIDC, only with `DOCUMENSO_OIDC=1`).
- Opt-in features: `DOCUMENSO_OIDC=1` starts the mock OIDC provider. Twenty multi-workspace needs `IS_MULTIWORKSPACE_ENABLED=true` (the compose default stays `false`) and the recipe in the README. Both stay off unless set.
- Additions only: `twentyMailApiUrl`, `calMailApiUrl`, `calApiKeyRateLimit`, `DOCUMENSO_OIDC_WELL_KNOWN_URL`, `DOCUMENSO_OIDC_CLIENT_ID`, `TWENTY_SEED_APPLE_WORKSPACE_SUBDOMAIN` and `TWENTY_SEED_YC_WORKSPACE_SUBDOMAIN`.
- Consumer GitHub pins are not bumped by this release. Each consumer bumps its own pin in a separate PR after the tag is pushed.

## [0.4.0] - 2026-11-10

- Twenty: opt-in `LOGIC_FUNCTION_TYPE` (`DISABLED`, `LAMBDA` or `LOCAL`, case-insensitive) is forwarded to the server and worker by name when set. Unset passes nothing, so the upstream default applies.
- Medusa: opt-in `MEDUSA_FF_RBAC` (`true` or `false`) is written into the harness-generated backend `.env`. Unset leaves the file unchanged, so Medusa's default (`false`) applies.
- Twenty: opt-in `HARNESS_TWENTY_CANARY_NAME` and `HARNESS_TWENTY_CANARY_VALUE` write one caller-named variable into the Twenty server and worker. The name must match `^[A-Z][A-Z0-9_]{2,63}$` and must not collide with a harness-owned name. The value is never logged or written to disk; it reaches the container by compose interpolation.
- Cloud (Claude Code): the session-start hook starts `dockerd` in its own session (`setsid -f`, standard streams detached), so the hook's teardown no longer stops it. Before, Docker could stop about 15 s after the session started.
- Behaviour change: when `PRODUCTS_ROOT` is unset, the forks are looked up at `../products` relative to the current directory, not inside the installed package. Set `PRODUCTS_ROOT` to keep any other path. Consumers whose `.env` has a blank `PRODUCTS_ROOT` now get this default. An unset or blank value whose default would fall inside `node_modules` makes the harness fail with `PRODUCTS_ROOT_DEFAULT_IN_NODE_MODULES`.
- Cal: `up cal` writes the root `.env` when it is missing, with generated `NEXTAUTH_SECRET` and `CALENDSO_ENCRYPTION_KEY`, mode 600. Values are never printed. Real values are never overwritten. If the Cal database volume exists, `up` refuses to create a new encryption key; reset with `CAL_DOWN_VOLUMES=1 npm run down -- cal`. `CAL_DOWN_VOLUMES=1` (exactly `1`) makes `down cal` remove the database volume; anything else keeps it.
- Twenty: the overlay pins Redis to `redis:8.10.3@sha256:1f88291b4c57bdf249f02eb085a8669889b2d2954e91d4de5118a5da6b78dd53` (ADR 0005). Before, the fork's floating `redis` tag was used.
- Twenty: opt-in `TWENTY_REQUIRE_FRESH=1` (exactly `1`) makes `up twenty` refuse, before compose, when `qa-harness-twenty_db-data` or `qa-harness-twenty_server-local-data` exists. Unset or blank does nothing; any other value fails with `TWENTY_REQUIRE_FRESH_INVALID`.

**Upgrade note.** Unset keeps the v0.3.1 override YAML and Medusa backend `.env` unchanged. A consumer that already exports `LOGIC_FUNCTION_TYPE` in its shell will now see it forwarded to the Twenty server and worker. An invalid `LOGIC_FUNCTION_TYPE` (not `DISABLED`, `LAMBDA` or `LOCAL`, case-insensitive, no surrounding spaces) or `HARNESS_TWENTY_CANARY_*` value now makes `up twenty` fail, and any `MEDUSA_FF_RBAC` other than exactly `true` or `false` (including Medusa-valid values such as `1`) makes `up medusa` fail. Before, these variables were ignored. Consumers that leave `PRODUCTS_ROOT` blank (the P2 and P6 `.env.example` do) should set it, or keep their forks at `../products` next to the directory they run from.

## [0.3.1] - 2026-11-03

- Cal: the API v2 spawn env now sets `DATABASE_URL` from `CAL_DB_URL` and passes `CALENDSO_ENCRYPTION_KEY` from the product root `.env` (shared value). Before, `POST /v2/bookings` answered 500 with "Can't reach database server at 127.0.0.1:5432" (Prisma's fallback), and `GET /v2/me` answered 500 ("CALENDSO_ENCRYPTION_KEY environment variable is not set"). `CAL_DB_URL` now defaults to `postgresql://postgres:@127.0.0.1:5450/calendso` (was `localhost`).
- Cal seed: a failed `yarn db-seed` is accepted only when the output names exactly `free@example.com` (so `teamfree@example.com` no longer matches) and the `users` row exists. Before, the output match alone was enough.
- Documenso: `documensoMailApiUrl` is exported from `src/config.ts` and `src/index.ts` (`http://127.0.0.1:9003/api/v1/mailbox`), with a test that it matches the compose port.
- Documenso: opt-in `DOCUMENSO_GOTENBERG=1` adds a pinned Gotenberg 8 service on `127.0.0.1:3010` (`docker/documenso.gotenberg.compose.yml`) and sets `NEXT_PRIVATE_DOCUMENT_CONVERSION_URL` in the app env. Unset keeps the compose argv and app env unchanged.
- Documenso: `down documenso` passes `--remove-orphans`, so the Gotenberg container is removed even when the flag is unset at `down` time.
- Medusa: opt-in `MEDUSA_FF_CACHING=true` (needs `MEDUSA_REDIS=1`) registers `@medusajs/medusa/caching` with the `caching-redis` provider. The legacy `cache-redis` entry stays. Unset keeps the rendered config unchanged. The provider writes `mc:*` keys.
- Twenty: `IS_MULTIWORKSPACE_ENABLED` is forwarded when set to a non-blank value. `docker/twenty.compose.yml` still sets it to `false`, and a forwarded value overrides that.
  STR-002 (create and delete a workspace through the API) is deferred to the P2 Twenty lane build, which uses a fresh database per run. Measured blockers on this stack: the create route refuses a sixth workspace without an enterprise key (`Cannot create more than 5 workspaces without a valid enterprise key`, FORBIDDEN); and the workspace-token exchange returns `WORKSPACE_NOT_FOUND` for a new workspace when the origin is an IP-based host (`127.0.0.1`), so delete was not verified.
- Twenty: opt-in `TWENTY_SERVER_REPLICAS=2` adds `server-2` on `127.0.0.1:3003` with `DISABLE_DB_MIGRATIONS=true` and `DISABLE_CRON_JOBS_REGISTRATION=true` (`docker/twenty.replicas.compose.yml`, ADR 0003). Any other non-blank value fails `up()` by name. `down twenty` passes `--remove-orphans`.
- Cloud (Claude Code): the session-start hook runs `docker login --password-stdin` when `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` are set, prints `harness: docker login ok`, and never prints the token. An uppercase letter in `DOCKERHUB_USERNAME` is rejected with a `harness:` error (Docker Hub names are lowercase). `index.docker.io` is added to the README domain list.

**Upgrade note.** Consumers who set none of the new variables keep the v0.3.0 compose argv, Medusa config and Documenso app env. Two changes apply to everyone: Cal's `CAL_DB_URL` default is now `127.0.0.1:5450`, and the Cal API v2 spawn env now includes `DATABASE_URL` and `CALENDSO_ENCRYPTION_KEY`. A Cal consumer whose `CAL_DB_URL` points elsewhere sees the same value as before.

## v0.3.0 — 2026-11-01

- Cal `up()` starts the Cal API v2 on `127.0.0.1:5555` (`apps/api/v2`, built with the fork's `build:docker` and `build` scripts, detached, pid in `.harness/cal-api.pid`) and Redis on `127.0.0.1:6381` (`docker/cal.redis.compose.yml`, `REDIS_URL` passed in the API's spawn env). `up()` returns only when the web root and `$CAL_API_BASE_URL/health` both answer 200, and the listeners are the recorded pids. A process the harness did not start that holds 5555 or 3000 makes `up()` fail and names it. `down()` stops the API, then the web, then compose (Postgres and Redis).
- Cal and Documenso processes merge a default `--max-old-space-size` into an existing `NODE_OPTIONS` (new helper `withHeapDefault`). Cal stays at 8192 MB. Documenso gets 7168 MB, which passed the build in the P2 probe (exit 134 at about 2 GB before). A caller's own heap limit is kept, with no second flag.
- Twenty: `docker/twenty.compose.yml` adds `extra_hosts: host.docker.internal:host-gateway` to `server` and `worker` (ADR 0002).
- Twenty forwards `OUTBOUND_HTTP_ALLOWED_INTERNAL_HOSTS`, `IS_BILLING_ENABLED`, `BILLING_STRIPE_API_KEY`, `BILLING_STRIPE_WEBHOOK_SECRET` and `BILLING_STRIPE_PUBLISHABLE_KEY` by name, only when set. Compose reads the value from the environment of `up`; no value is written to `.harness/twenty.runtime.compose.yml`.
- `down documenso` stops only the process tree tied to the pid record, and deletes the record only after port 3001 is free. A record whose root had already exited, with its server still on the port, no longer loses track of the server; a listener is signaled only when the record is its ancestor. If the port is still held, `down` exits non-zero and names the recorded pid and the listeners.
- Cal API v2 is started with `NODE_ENV=production`, a per-run generated `JWT_SECRET` (never written to disk), and the shared web values from the Cal `.env`. `STRIPE_API_KEY` is a real credential: it comes from the environment or the harness `.env`, and a missing one fails `up` by name. The API log line redacts every secret.
- Deviations from the plan, recorded for the record: (1) `NODE_ENV=production` is passed to the Cal API. Without it, `apps/api/v2/src/swagger/generate-swagger.ts:32` throws `Missing environment variable: NODE_ENV`; `generateSwaggerForApp` (`generate-swagger.ts:21`) is async and `src/main.ts:71` does not await it, so the rejection is unhandled and Node exits with code 1 (reproduced, exit 1 within 60 s; with `NODE_ENV=production` the API stays up with health 200). (2) `STRIPE_API_KEY` and `STRIPE_WEBHOOK_SECRET` are external credentials (`apps/api/v2/src/config/app.ts:39-40`): they are never generated, and a missing `STRIPE_API_KEY` fails `up` by name. (3) On Docker Desktop, `host.docker.internal` resolves to an IPv6 gateway, not IPv4 (see ADR 0002). (4) `down documenso` signals only the tree owned by the pid record and removes the record only after port 3001 is free.

**Upgrade note.** Consumers who set none of the new variables get the same Cal web, Twenty and Documenso behaviour, with two exceptions: `up cal` now also starts the API v2 and Redis (both stop in `down cal`), and Documenso now sets a 7168 MB heap default when `NODE_OPTIONS` is unset. The Cal compose `up` now waits for the Redis healthcheck as well as Postgres.

## v0.2.18 — 2026-10-29

- With `HARNESS_PG_STATS=1`, Cal `up()` waits only on the fork's `postgres` service (`up -d --wait postgres`). `--wait` on every service failed because the fork's one-shot `postgres_is_ready` container exits by design. Unset or `true` keeps the v0.2.17 argv (`up -d`).

## v0.2.17 — 2026-10-29

- Optional `HARNESS_EL_PRELOAD` (an absolute path to a readable file) and `HARNESS_EL_OUT` (an absolute directory, created when missing) add `--require=<preload>` to the Node processes of Cal's web server, the Medusa backends, the Documenso app (and its build and seed, which share its env) and the Twenty server and worker, and set `HARNESS_EL_OUT` and `HARNESS_EL_ROLE` in each. Unset or blank keeps every process env byte-identical to v0.2.16. An invalid path makes `up()` fail before any file is written.
- Optional `HARNESS_PG_STATS=1` (exact value) starts the Medusa, Documenso, Cal and Twenty Postgres with `pg_stat_statements` preloaded and `track_io_timing` on, then runs `CREATE EXTENSION IF NOT EXISTS pg_stat_statements` once the database is healthy. Unset, `true` or blank keeps the stock command and creates no extension. A failed `CREATE EXTENSION` makes `up()` fail, with the psql message.

## v0.2.16 — 2026-10-29

- Optional API_RATE_LIMITING_SHORT_TTL_IN_MS, API_RATE_LIMITING_SHORT_LIMIT, API_RATE_LIMITING_LONG_TTL_IN_MS, API_RATE_LIMITING_LONG_LIMIT, APPLICATION_API_RATE_LIMITING_TTL_IN_MS and APPLICATION_API_RATE_LIMITING_LIMIT are written into the Twenty server and worker when set to a whole number of at least 1. Blank or unset keeps the image default. Nothing else is forwarded.

## v0.2.15 — 2026-10-24

- Cal `up()` and `down()` read the port listener on Linux from `/proc/net/tcp`, `/proc/net/tcp6` and `/proc/<pid>/fd`. lsof skipped the Next.js server because its name `next-server (v16.x)` has an unbalanced parenthesis, so `up()` failed with "no listener pid could be read" on Linux. lsof stays as the fallback and the macOS lookup; Windows is unchanged.

## v0.2.14 — 2026-10-24

- Cal `up()` returns once Cal is healthy. The web server is the Next.js server itself: node runs the fork's `next` bin from `apps/web` with the arguments of the fork's `start` script, with no shell and no yarn in between. It is detached on every platform, and its pid and start mark are recorded in `.harness/cal-web.pid`. After Cal is healthy, `up()` fails unless the port-3000 listener is the recorded pid.
- Cal `down()` stops the recorded pid when its start mark matches: `taskkill /T` on Windows, the process group on POSIX. It keeps `.harness/cal-web.pid` while the port is still held, and throws naming the recorded pid and start mark when the listener does not match. It never signals a pid whose start mark differs, and it removes the database container only after the port is free.
- Cal's seed presence check reads the `users` table (the fork maps `model User` to `users`); before, it failed on every `up` and re-ran `yarn db-seed`.
- The seeded API key is no longer printed in the `up` log (`Created seeded API Key: ***`).

## v0.2.13 — 2026-10-24

- security: upgrade zod to 4.x (GHSA-mrhx-c7xc-m3w5). `npm audit --audit-level=high` now passes. Config validation uses `z.url()` and `z.email()` with an explicit trim. Behaviour is unchanged except one edge case: a blank `TWENTY_EMAIL` now loads as the default admin email (zod 3 loaded it as undefined).
- `MEDUSA_SECOND_BASE_URL` (optional, unset = none) starts a second Medusa backend on the same database after the primary is healthy. It must be `127.0.0.1` on a different port. Its pid record stores `baseUrl`, so `down()` stops it even if the env var is removed. If the primary is already healthy while the variable is set, `up()` throws and asks you to run `down` first. A listener already answering on the second port is accepted only when `medusa-backend-2.pid` records a live pid for that URL.
- `MEDUSA_LOCK` (`memory` default, or `redis`) adds the Redis locking provider to the runtime Medusa config. `redis` requires `MEDUSA_REDIS=1`. A blank value means `memory`. The `memory` output is unchanged.

## v0.2.12 — 2026-10-23

- Package entry re-exports `TWENTY_DEFAULT_ADMIN_EMAIL` and `TWENTY_DEV_SEED_PASSWORD`, so consumers can import the Twenty dev-seeder login. These are the fork's public dev-seeder values, not production secrets.

## v0.2.11 — 2026-10-17

- Medusa `up()` runs `medusa build` with `NODE_ENV=production`. Stock `medusa build` sets development, which shipped a development admin bundle (error boundary "Error Details (Development Mode)" with stack traces, dev React warnings).
- `.medusa/server/harness-build.json` now records `"mode":"production"`. A cached build whose marker lacks it (every build made before v0.2.11) is rebuilt once on the next `up()`.

## v0.2.9 — 2026-10-15

- Medusa adapter targets `medusa-dtc-starter`: harness Postgres (and opt-in Redis), production backend on **127.0.0.1:9000**, storefront on **127.0.0.1:8000**, `seed()` (German Warehouse, Featured collection, `QA10`, US region, customer), `proveAuth()`, and gitignored runtime `medusa-config.js` when `MEDUSA_REDIS=1` or `MEDUSA_STRIPE=1` (default off). Stripe CLI webhook path: `/hooks/payment/stripe_stripe`.

## v0.2.8 - 2026-10-14

- Twenty `seed()` reports the real docker exec error when the seed command fails but the seed user is already present, instead of asserting an already-seeded database.

## v0.2.7 — 2026-10-13

- Twenty pins `twentycrm/twenty:v2.44.0` in `docker/twenty.compose.yml`, rejects `latest`, and inspects the running server image after `docker compose up -d --wait`. Server `healthcheck.start_period` is 300s so compose `--wait` tolerates a slow first boot.
- Twenty `health()` / `waitHealthy()` require HTTP **200** on `GET /healthz` (default wait budget 10 minutes, override with `TWENTY_WAIT_MS`). Default `TWENTY_BASE_URL` is `http://127.0.0.1:3002`.
- Twenty `up()` bootstraps gitignored `packages/twenty-docker/.env` secrets (`ENCRYPTION_KEY`, `APP_SECRET`) when missing or placeholder. If harness Twenty volumes already exist, it refuses to generate new keys while either secret is still missing or a placeholder (reset with `down -v`); it does not detect a mismatch between existing real keys and volume contents.
- Twenty `authenticate()` uses the fork’s `signIn` metadata mutation (workspace `loginToken` + `getAuthTokensFromLoginToken` when needed). Defaults: Admin `jane.austen@apple.dev` and the shared dev-seeder `TWENTY_PASSWORD` (override in harness `.env`). `proveAuth()` posts `currentUser` on `/metadata` with the Bearer token.
- Twenty `seed()` skips when Jane is already present; fails with reset instructions if re-seed errors on a populated DB. `down()` keeps volumes; optional `TWENTY_DOWN_VOLUMES=1` runs `down -v`.
- P1 notes: browser session is an httpOnly cookie (`useMarkSessionActive.ts`); client flag `isCookieAuthActiveState` in `localStorage` (`isCookieAuthActiveState.ts`). Mailpit **8025** / **1025** vs Documenso Inbucket **9003** / **2525**.

## v0.2.6 — 2026-10-13

- Documenso `up()` records the harness-started web server pid in `.harness/documenso-web.pid`. `down()` stops only that process tree (Windows: `taskkill /PID … /T /F`; Linux: process group `SIGTERM`) and removes the pid file. A missing or stale pid file does not throw. If the listen port is still in use after that stop, `down()` fails with the listener report and does not kill any other process.
- Optional `DANGEROUS_BYPASS_RATE_LIMITS=true` on the harness process (test/CI only) is forwarded into the Documenso app env when the value is exactly `true`. Unset or any other value leaves rate limits enabled.

## v0.2.5 — 2026-10-12

- Documenso `up()` sets local PDF signing to the fork example certificate at `apps/remix/example/cert.p12` (`NEXT_PRIVATE_SIGNING_TRANSPORT=local`, absolute `NEXT_PRIVATE_SIGNING_LOCAL_FILE_PATH`, empty passphrase). Remix start is `NODE_ENV=production`, so Documenso will not load `./example/cert.p12` by itself. If that file is missing, `up()` stops before Docker and prints the path.
- `.harness/documenso-web.log` is appended on each web start. A spawn banner marks the new process, so earlier seal and job errors stay in the log.

## v0.2.4 — 2026-10-11

- Optional `DOCUMENSO_PUBLIC_URL` (for example `http://p1.lvh.me:3001`) sets `NEXT_PUBLIC_WEBAPP_URL` so WebAuthn can use a hostname RP ID. `NEXT_PRIVATE_INTERNAL_WEBAPP_URL`, listen, and health stay on `DOCUMENSO_BASE_URL` (`http://127.0.0.1:3001`). Unset keeps v0.2.3 behaviour.
- `DOCUMENSO_PUBLIC_URL` must be http(s), its port must match the listen port, and its hostname must not be localhost or an IP. Before `up()`, the hostname must resolve to `127.0.0.1` (hosts file); there is no localhost fallback.
- When the public URL is set, a process that already answers on `127.0.0.1:3001` with a different `NEXT_PUBLIC_WEBAPP_URL` is reported as stale. The harness never kills it.

## v0.2.3 — 2026-10-11

- Documenso `up()` starts the harness-owned Postgres (127.0.0.1:5451) and Inbucket (SMTP 127.0.0.1:2525), then migrates, seeds, builds, and starts the stock Remix app on 127.0.0.1:3001. It no longer depends on the fork's `docker/development/compose.yml`.
- Documenso `up()` requires Node 24 or newer and stops before any side effect on older Node.
- Documenso health requires HTTP 200 on `/signin` and `/api/auth/csrf` on 127.0.0.1. A localhost-only answer is reported as an `ENVIRONMENT finding`, never a pass.
- A port that is in use by an unhealthy process is reported with its PID and executable (Windows). The harness never stops it.
- Default `DOCUMENSO_BASE_URL` is `http://127.0.0.1:3001` and `DOCUMENSO_DB_URL` uses port 5451. `localhost` is rejected.
- Add `npm test` (node:test, no new dependency) and `npm run check`. CI runs `npm test`. The packed tarball includes `docker/documenso.compose.yml`.
- `composeUp` accepts `{ wait: true }` (`docker compose up -d --wait`). `pollHealth` accepts `isOk` and `alternateLoopback`. Defaults are unchanged for Cal.

## v0.2.2 — 2026-10-09

- Add MIT `LICENSE`, `SECURITY.md`, `.github/CODEOWNERS`, pull request template, and `CONTRIBUTING.md`.
- Add CI workflow: actionlint, `npm ci` / `prepare`, typecheck, build, `npm pack --dry-run` contents checks, import smoke, and `npm audit --audit-level=high`.
- Add PR title validation, CodeQL (TypeScript and GitHub Actions), and Dependabot for npm and GitHub Actions.
- Add `.nvmrc` (Node 22) and `.editorconfig`.
- Security: bump `@faker-js/faker` to 10.6.0 (GHSA-qxc2-j82w-r537). Harness factory helpers already used v10-compatible APIs (`faker.person.*`, `faker.internet.email`); no source changes required.

## v0.2.1 — 2026-10-08

- Generate Cal tRPC types with `yarn turbo run build --filter=@calcom/trpc` before `next build`, then require `packages/trpc/types/server/routers/_app.d.ts`.
- Skip Cal `next build` only when `apps/web/.next/required-server-files.json` exists and `harness-build.json` `gitSha` matches product `HEAD`. Uncommitted Cal working-tree edits are not detected; use `CAL_WEB_REBUILD=1` after local Cal edits.
- `CAL_TRPC_BUILD_MS` overrides the tRPC turbo timeout (default 600000, min 120000).
- Add `npm run typecheck` (`tsc --noEmit`).

## v0.2.0 — 2026-10-08

- Default Cal `up()` to `next build` then `next start`.
- Skip `next build` when a production `.next` marker exists unless `CAL_WEB_REBUILD=1`.

[Unreleased]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.6.1...HEAD
[0.6.1]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.5.1...v0.6.1
[0.5.1]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/Jayami123/qa-portfolio-harness/compare/v0.3.0...v0.3.1
