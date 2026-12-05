import fs from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";
import { documensoListen, parseDocumensoPublicUrl } from "./adapters/documenso-env.js";
import { assertMedusaSecondBaseUrl } from "./adapters/medusa-env.js";
import { TWENTY_DEFAULT_ADMIN_EMAIL, TWENTY_DEV_SEED_PASSWORD } from "./adapters/twenty-env.js";
import { HARNESS_ROOT, p4ProductRoot } from "./paths.js";
import { parseP4LlmMode, parseP4NightlyProvider, parseStubApiBase, type P4NightlyProvider } from "./adapters/litellm-env.js";
import {
  parseOpenClawChannelMockFlag,
  parseOpenClawLoopDetectionFlag,
  parseOpenClawNightlyModelFlag,
  parseOpenClawResponsesFlag,
  parseOpenClawWebFetchHosts,
  parseOpenClawWebFetchPrivateNetworkFlag,
  resolveOpenClawNightlyModel,
} from "./adapters/openclaw-env.js";
import { resolveLibreChatModels } from "./adapters/librechat-env.js";
import { parseSecondIdentityFlag } from "./adapters/p4-second-identity.js";
import { parseMailFlag } from "./adapters/greenmail-env.js";
import { mattermostPostsOption } from "./adapters/mattermost-posts.js";
import { penpotPluginOption } from "./adapters/penpot-plugin.js";
import {
  LIBRECHAT_TOOL_APPROVAL_INVALID,
  type LibreChatToolApproval,
  parseAllowAlwaysFlag,
  parseToolApprovalFlag,
  parseToolApprovalMode,
  parseToolApprovalRules,
} from "./adapters/librechat-approval.js";
import { resolveLibreChatMcpOauth, type LibreChatMcpOauth } from "./adapters/librechat-oauth.js";
import { parseMcpRecordingFlag } from "./adapters/librechat-recording.js";
import { isForkProductId, type P4ProductId, type ProductId } from "./types.js";

loadDotenv({ path: path.join(HARNESS_ROOT, ".env") });

/** Inbucket REST mailbox base for Documenso e-mail checks. Must match the host port in docker/documenso.compose.yml (9003). */
export const documensoMailApiUrl = "http://127.0.0.1:9003/api/v1/mailbox";

/** Mailpit REST API base for Twenty e-mail checks. Must match the host port of the mailpit service in docker/twenty.compose.yml (8025). */
export const twentyMailApiUrl = "http://127.0.0.1:8025/api/v1";

/** Mailpit REST API base for the Cal catcher that `up cal` starts. Must match the host UI port in docker/cal.mail.compose.yml (8026). */
export const calMailApiUrl = "http://127.0.0.1:8026/api/v1";

const emptyToUndefined = (value: unknown) => (value === "" || value === undefined ? undefined : value);

function medusaSecondBaseUrl(primaryBaseUrl: string, secondBaseUrl: string | undefined): string | undefined {
  if (secondBaseUrl === undefined) {
    return undefined;
  }
  const clean = secondBaseUrl.replace(/\/$/, "");
  assertMedusaSecondBaseUrl(primaryBaseUrl, clean);
  return clean;
}

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

/** Thrown when PRODUCTS_ROOT is unset or blank and the default resolves inside node_modules. */
export const PRODUCTS_ROOT_DEFAULT_IN_NODE_MODULES = "PRODUCTS_ROOT_DEFAULT_IN_NODE_MODULES";

/**
 * Set: path.resolve(raw), as before (relative to the current directory).
 * Unset or blank: path.resolve(cwd, "..", "products"). If any path segment of that result is exactly
 * "node_modules", throw `${PRODUCTS_ROOT_DEFAULT_IN_NODE_MODULES}: ...`. Only the default is checked.
 */
export function resolveProductsRoot(raw: string | undefined, cwd: string): string {
  if (raw !== undefined && raw.trim() !== "") {
    return path.resolve(raw);
  }
  const resolved = path.resolve(cwd, "..", "products");
  if (resolved.split(path.sep).includes("node_modules")) {
    throw new Error(
      `${PRODUCTS_ROOT_DEFAULT_IN_NODE_MODULES}: the default ../products resolves inside node_modules (${resolved}). Set PRODUCTS_ROOT to the folder that holds the product forks.`,
    );
  }
  return resolved;
}

const envSchema = z.object({
  PRODUCTS_ROOT: optionalString,
  CAL_PRODUCT_DIR: optionalString,
  DOCUMENSO_PRODUCT_DIR: optionalString,
  MEDUSA_PRODUCT_DIR: optionalString,
  TWENTY_PRODUCT_DIR: optionalString,

  CAL_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:3000"),
  CAL_API_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:5555"),
  CAL_DB_URL: z.string().trim().min(1).default("postgresql://postgres:@127.0.0.1:5450/calendso"),
  CAL_WEBHOOK_SECRET: optionalString,
  CAL_API_KEY: optionalString,

  DOCUMENSO_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:3001"),
  DOCUMENSO_DB_URL: z
    .string()
    .trim()
    .min(1)
    .default("postgres://documenso:password@127.0.0.1:5451/documenso"),
  DOCUMENSO_PUBLIC_URL: optionalString,
  DOCUMENSO_API_TOKEN: optionalString,

  MEDUSA_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:9000"),
  /** Optional second Medusa backend on the same database. Unset means none. */
  MEDUSA_SECOND_BASE_URL: z.preprocess(emptyToUndefined, z.string().trim().pipe(z.url()).optional()),
  MEDUSA_DB_URL: z
    .string()
    .trim()
    .min(1)
    .default("postgres://medusa:medusa@127.0.0.1:5433/medusa"),
  MEDUSA_STOREFRONT_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8000"),
  MEDUSA_ADMIN_EMAIL: optionalString,
  MEDUSA_ADMIN_PASSWORD: optionalString,
  MEDUSA_PUBLISHABLE_API_KEY: optionalString,
  MEDUSA_SEED_CUSTOMER_EMAIL: optionalString,
  MEDUSA_SEED_CUSTOMER_PASSWORD: optionalString,
  STRIPE_API_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  NEXT_PUBLIC_STRIPE_KEY: optionalString,

  TWENTY_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:3002"),
  TWENTY_DB_URL: z
    .string()
    .trim()
    .min(1)
    .default("postgres://postgres:postgres@127.0.0.1:5434/default"),
  TWENTY_EMAIL: z.preprocess(emptyToUndefined, z.string().trim().pipe(z.email()).optional()).default(TWENTY_DEFAULT_ADMIN_EMAIL),
  TWENTY_PASSWORD: z
    .preprocess(emptyToUndefined, z.string().trim().min(1).optional())
    .default(TWENTY_DEV_SEED_PASSWORD),
  TWENTY_API_KEY: optionalString,
  TWENTY_IMAGE_TAG: z.string().trim().min(1).default("v2.44.0"),
  /** Exactly "1" starts the Twenty MCP credential and readiness step (P4). Anything else is off. */
  TWENTY_MCP: optionalString,
  /** Readiness budget for the P4 products in ms. Unset uses the default in each adapter. */
  P4_WAIT_MS: optionalString,

  // P4 products (image-only). Database passwords are NOT in these defaults: each compose run generates its own
  // and writes it to .harness/<product>-run.json (CLAUDE.md: no passwords in committed files).
  NEXTCLOUD_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8080"),
  NEXTCLOUD_MCP_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8765/mcp"),
  /** H2: P4_SECOND_IDENTITY=1 creates a second user per server (off by default). */
  P4_SECOND_IDENTITY: z.string().trim().default(""),
  /** H7: P4_SECOND_POSTS=1 makes the second identity seed posts in Mattermost. Needs P4_SECOND_IDENTITY=1. Off by default. */
  P4_SECOND_POSTS: z.string().trim().default(""),
  /** H6: P4_PENPOT_PLUGIN=1 runs the Penpot MCP per user, with a browser tab per profile. Needs P4_SECOND_IDENTITY=1. */
  P4_PENPOT_PLUGIN: z.string().trim().default(""),
  /** H1: P4_MAIL=1 starts GreenMail and configures the Nextcloud Mail app against it. Off by default. */
  P4_MAIL: z.string().trim().default(""),
  NEXTCLOUD_DB_URL: z.string().trim().min(1).default("postgres://nextcloud@127.0.0.1:5460/nextcloud"),
  OUTLINE_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:3011"),
  OUTLINE_DB_URL: z.string().trim().min(1).default("postgres://outline@127.0.0.1:5461/outline"),
  SYNAPSE_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8008"),
  /** What Synapse believes its public address is, and what an Android emulator uses (10.0.2.2 is the host). */
  SYNAPSE_PUBLIC_BASEURL: z.string().trim().pipe(z.url()).default("http://10.0.2.2:8008"),
  /** Host port of the HTTPS front (loopback only). The public address below uses the same number by default. */
  SYNAPSE_HTTPS_PORT: z.coerce.number().int().min(1024).max(65535).default(8448),
  /** The https address an emulator uses, and the base_url of the https well-known. */
  SYNAPSE_PUBLIC_HTTPS_URL: z.string().trim().pipe(z.url()).default("https://10.0.2.2:8448"),
  /** Exactly 0 skips the HTTPS front and the local CA (the shape before 0.6.16). Anything else, or unset, keeps it on. */
  SYNAPSE_TLS: z.string().trim().default(""),
  OPENTODO_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8082"),
  /** Passed to the OpenTodo container as its own OPENTODO_BASE_URL (cookies, origin check). */
  OPENTODO_PUBLIC_URL: z.string().trim().pipe(z.url()).default("http://10.0.2.2:8082"),
  /** Vaultwarden is always https (the harness CA); Bitwarden Android refuses cleartext. */
  VAULTWARDEN_BASE_URL: z.string().trim().pipe(z.url()).default("https://127.0.0.1:8449"),
  /** Passed to the container as DOMAIN, and what an Android emulator uses (10.0.2.2 is the host). */
  VAULTWARDEN_PUBLIC_URL: z.string().trim().pipe(z.url()).default("https://10.0.2.2:8449"),
  /** Host port (loopback only), mapped to the container's ROCKET_PORT. */
  VAULTWARDEN_HTTPS_PORT: z.coerce.number().int().min(1024).max(65535).default(8449),
  PENPOT_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:9001"),
  PENPOT_MCP_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:4401/mcp"),
  PENPOT_DB_URL: z.string().trim().min(1).default("postgres://penpot@127.0.0.1:5462/penpot"),
  MATTERMOST_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8065"),
  MATTERMOST_MCP_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:8066/mcp"),
  MATTERMOST_DB_URL: z.string().trim().min(1).default("postgres://mattermost@127.0.0.1:5463/mattermost"),

  // Agent hosts (ADR 0007). Host ports are loopback. In-container networking uses the qa-harness-p4 aliases (review answer 0.1).
  // Stub mode is the default and p4-stub uses mock_response (review answer 0.9). Gemma is not called in B1.
  LITELLM_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:4000"),
  P4_LLM_MODE: z.string().trim().default("stub"),
  // Optional. When set, p4-stub routes to this OpenAI-compatible stub instead of mock_response. Blank means unset.
  P4_STUB_API_BASE: z.string().trim().default(""),
  // Optional. Which provider p4-nightly uses: gemma (default, blank) or deepseek. Read only in nightly mode.
  P4_NIGHTLY_PROVIDER: z.string().trim().default(""),
  // Optional. Comma-separated LiteLLM aliases LibreChat lists. Blank means the default (p4-stub, plus p4-nightly in nightly mode).
  LIBRECHAT_MODELS: z.string().trim().default(""),
  LIBRECHAT_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:3080"),
  LIBRECHAT_DB_URL: z.string().trim().min(1).default("mongodb://127.0.0.1:27017/LibreChat"),
  LIBRECHAT_MCP_PRODUCTS: z.string().trim().default("nextcloud,outline,twenty,penpot,mattermost"),
  /** H3: LibreChat tool-approval policy (endpoints.agents.toolApproval). Off unless LIBRECHAT_TOOL_APPROVAL=1. */
  LIBRECHAT_TOOL_APPROVAL: z.string().trim().default(""),
  LIBRECHAT_TOOL_APPROVAL_MODE: z.string().trim().default(""),
  LIBRECHAT_TOOL_APPROVAL_ALLOW: z.string().trim().default(""),
  LIBRECHAT_TOOL_APPROVAL_DENY: z.string().trim().default(""),
  LIBRECHAT_TOOL_APPROVAL_ASK: z.string().trim().default(""),
  /** Offer "Always allow" (toolApproval.allowAlways). Exactly 1 turns it on; needs LIBRECHAT_TOOL_APPROVAL=1. */
  LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS: z.string().trim().default(""),
  /** H4: OAuth sign-in for OAuth-capable MCP servers. Exactly 1 turns it on; unset is off (librechat-oauth.ts). */
  LIBRECHAT_MCP_OAUTH: z.string().trim().default(""),
  /** H9: MCP recording proxy between LibreChat and each MCP server. Off unless LIBRECHAT_MCP_RECORDING=1. */
  LIBRECHAT_MCP_RECORDING: z.string().trim().default(""),
  OPENCLAW_BASE_URL: z.string().trim().pipe(z.url()).default("http://127.0.0.1:18789"),
  // Opt-in, exact value "1": enables the gateway's POST /v1/responses endpoint so runTask() works. Unset changes nothing.
  OPENCLAW_RESPONSES_API: z.string().trim().default(""),
  // Opt-in L4 primitives (v0.6.4), all off by default. Flags are exactly "1"; the host list is comma-separated exact hostnames.
  OPENCLAW_CHANNEL_MOCK: z.string().trim().default(""),
  OPENCLAW_LOOP_DETECTION: z.string().trim().default(""),
  OPENCLAW_WEB_FETCH_ALLOWED_HOSTS: z.string().trim().default(""),
  OPENCLAW_WEB_FETCH_PRIVATE_NETWORK: z.string().trim().default(""),
  OPENCLAW_NIGHTLY_MODEL: z.string().trim().default(""),
});

export interface ProductConfig {
  id: ProductId;
  productRoot: string;
  baseUrl: string;
  dbUrl: string;
}

export interface CalConfig extends ProductConfig {
  id: "cal";
  apiBaseUrl: string;
  webhookSecret?: string;
  apiKey?: string;
}

export interface DocumensoConfig extends ProductConfig {
  id: "documenso";
  apiToken?: string;
  /** Browser / passkey origin. Unset keeps NEXT_PUBLIC_WEBAPP_URL on baseUrl. */
  publicUrl?: string;
}

export interface MedusaConfig extends ProductConfig {
  id: "medusa";
  storefrontUrl: string;
  adminEmail?: string;
  adminPassword?: string;
  publishableApiKey?: string;
  stripeApiKey?: string;
  stripeWebhookSecret?: string;
  stripePublishableKey?: string;
  /** Second backend base URL, validated against the primary. Undefined when MEDUSA_SECOND_BASE_URL is unset. */
  secondBaseUrl?: string;
}

export interface TwentyConfig extends ProductConfig {
  id: "twenty";
  email: string;
  password: string;
  apiKey?: string;
  imageTag: string;
  /** H2: a second workspace member (the seeder's shared password), its key in twenty-b-run.json. Off unless P4_SECOND_IDENTITY=1. */
  secondIdentity: boolean;
}

/** P4 products. productRoot is .harness/<product> (ADR 0006, D1); no fork is read. */
export interface NextcloudConfig extends ProductConfig {
  id: "nextcloud";
  mcpUrl: string;
  /** H2: a second user, its app password in nextcloud-b-run.json. Off unless P4_SECOND_IDENTITY=1. */
  secondIdentity: boolean;
  /** H1: GreenMail and the Mail app accounts for each identity. Off unless P4_MAIL=1. */
  mail: boolean;
}

export interface OutlineConfig extends ProductConfig {
  id: "outline";
  /** Outline's built-in MCP lives on the app origin at /mcp (ADR 0006). */
  mcpUrl: string;
  /** H2: a second user with its own API key, in outline-b-run.json. Off unless P4_SECOND_IDENTITY=1. */
  secondIdentity: boolean;
}

/** P3 products (ADR 0009). Image-only; productRoot is .harness/<product>. dbUrl is a placeholder: no database is opened. */
export interface SynapseConfig extends ProductConfig {
  id: "synapse";
  /** The address Synapse advertises (public_baseurl); an emulator reaches the host at 10.0.2.2. */
  publicBaseUrl: string;
  /** Host port of the HTTPS front (127.0.0.1 only). */
  httpsPort: number;
  /** The https address an emulator uses; also the base_url of the https well-known. No trailing slash. */
  publicHttpsUrl: string;
  /** False when SYNAPSE_TLS=0: no front container, no CA, no `tls` object in seed.json. */
  tlsEnabled: boolean;
}

export interface OpenTodoConfig extends ProductConfig {
  id: "opentodo";
  /** The address the container is told it is served from (OPENTODO_BASE_URL inside the container). */
  publicUrl: string;
}

export interface VaultwardenConfig extends ProductConfig {
  id: "vaultwarden";
  /** The address the container is told it is served from (DOMAIN inside the container). No trailing slash. */
  publicUrl: string;
  /** Host port (127.0.0.1 only), mapped to the container's ROCKET_PORT. */
  httpsPort: number;
}

export interface PenpotConfig extends ProductConfig {
  id: "penpot";
  mcpUrl: string;
  /** H2: a second profile, logged in over RPC. The MCP is single-user and takes no credential. Off unless P4_SECOND_IDENTITY=1. */
  secondIdentity: boolean;
  /** H6: P4_PENPOT_PLUGIN=1 runs the MCP in multi-user mode and keeps a browser tab per profile with the plugin running. Off by default. */
  perUserPlugin: boolean;
}

export interface MattermostConfig extends ProductConfig {
  id: "mattermost";
  mcpUrl: string;
  /** H2: a second member account with its own PAT, in mattermost-b-run.json. Off unless P4_SECOND_IDENTITY=1. */
  secondIdentity: boolean;
  /** H7: the second identity posts in town-square. Off unless P4_SECOND_POSTS=1 (which needs secondIdentity). */
  secondPosts: boolean;
}

/** LiteLLM proxy (ADR 0007). No database in B1. The stub alias is config-level mock_response (review answer 0.9). */
export interface LiteLlmConfig extends ProductConfig {
  id: "litellm";
  mode: "stub" | "nightly";
  /** Validated P4_STUB_API_BASE. undefined keeps the p4-stub mock_response. */
  stubApiBase: string | undefined;
  /** Validated P4_NIGHTLY_PROVIDER. Blank is gemma. Only p4-nightly uses it; there is no fallback (D14). */
  nightlyProvider: P4NightlyProvider;
}

/** LibreChat chat host. mcpProducts are Part A product ids whose MCP credentials go into its env (review answer 0.1). */
export interface LibreChatConfig extends ProductConfig {
  id: "librechat";
  mcpProducts: string[];
  /** Model aliases LibreChat lists, in order. The first is the default. Never includes p4-nightly in stub mode. */
  models: string[];
  /** H3: the endpoints.agents.toolApproval policy, or null (off, the default). */
  toolApproval: LibreChatToolApproval | null;
  /** H4: OAuth sign-in for the capable products, or null (off, the default). Set only with LIBRECHAT_MCP_OAUTH=1. */
  mcpOauth: LibreChatMcpOauth | null;
  /** H9: true routes each MCP server through the recording proxy (LIBRECHAT_MCP_RECORDING=1). Off by default. */
  mcpRecording: boolean;
  /** H6: true only when P4_PENPOT_PLUGIN is exactly "1". Penpot is then called with the owner's token in its URL. */
  penpotPlugin: boolean;
}

export interface OpenClawConfig extends ProductConfig {
  id: "openclaw";
  /** OPENCLAW_RESPONSES_API=1: the gateway serves POST /v1/responses (headless agent run). */
  responsesApi: boolean;
  /** OPENCLAW_CHANNEL_MOCK=1 (H1): the config enables the mock Telegram channel. */
  channelMock: boolean;
  /** OPENCLAW_LOOP_DETECTION=1 (H4). */
  loopDetection: boolean;
  /** OPENCLAW_WEB_FETCH_ALLOWED_HOSTS (H4): exact hostnames web_fetch may reach on a private network. Empty is off. */
  webFetchAllowedHosts: string[];
  /** OPENCLAW_WEB_FETCH_PRIVATE_NETWORK=1 (H4): the broad opt-in. */
  webFetchPrivateNetwork: boolean;
  /** OPENCLAW_NIGHTLY_MODEL=1 (H5): primary model p4-nightly. Only valid with P4_LLM_MODE=nightly. */
  nightlyModel: boolean;
}

export type P4Config =
  | NextcloudConfig
  | OutlineConfig
  | PenpotConfig
  | MattermostConfig
  | LiteLlmConfig
  | LibreChatConfig
  | OpenClawConfig;

export interface HarnessConfig {
  productsRoot: string;
  cal: CalConfig;
  documenso: DocumensoConfig;
  medusa: MedusaConfig;
  twenty: TwentyConfig;
}

function resolveExistingDir(label: string, dir: string): string {
  const resolved = path.resolve(dir);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `${label} does not exist: ${resolved}. Set PRODUCTS_ROOT (or the product-specific *_PRODUCT_DIR) in .env.`,
    );
  }
  return resolved;
}

type ParsedEnv = z.infer<typeof envSchema>;

/*
 * One builder per product. Each resolves only its own root (resolveExistingDir), so a missing sibling
 * fork cannot fail a different product's lookup. loadConfig() calls all four (eager, unchanged);
 * loadProductConfig() calls one.
 */

function buildCalConfig(parsed: ParsedEnv, productsRoot: string): CalConfig {
  return {
    id: "cal",
    productRoot: resolveExistingDir("Cal product root", parsed.CAL_PRODUCT_DIR ?? path.join(productsRoot, "cal")),
    baseUrl: parsed.CAL_BASE_URL.replace(/\/$/, ""),
    apiBaseUrl: parsed.CAL_API_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.CAL_DB_URL,
    webhookSecret: parsed.CAL_WEBHOOK_SECRET,
    apiKey: parsed.CAL_API_KEY,
  };
}

function buildDocumensoConfig(parsed: ParsedEnv, productsRoot: string): DocumensoConfig {
  return {
    id: "documenso",
    productRoot: resolveExistingDir(
      "Documenso product root",
      parsed.DOCUMENSO_PRODUCT_DIR ?? path.join(productsRoot, "documenso"),
    ),
    baseUrl: parsed.DOCUMENSO_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.DOCUMENSO_DB_URL,
    publicUrl: parsed.DOCUMENSO_PUBLIC_URL
      ? parseDocumensoPublicUrl(
          parsed.DOCUMENSO_PUBLIC_URL,
          documensoListen(parsed.DOCUMENSO_BASE_URL.replace(/\/$/, "")).port,
        )
      : undefined,
    apiToken: parsed.DOCUMENSO_API_TOKEN,
  };
}

function buildMedusaConfig(parsed: ParsedEnv, productsRoot: string): MedusaConfig {
  return {
    id: "medusa",
    productRoot: resolveExistingDir(
      "Medusa product root",
      parsed.MEDUSA_PRODUCT_DIR ?? path.join(productsRoot, "medusa-dtc-starter"),
    ),
    baseUrl: parsed.MEDUSA_BASE_URL.replace(/\/$/, ""),
    secondBaseUrl: medusaSecondBaseUrl(parsed.MEDUSA_BASE_URL.replace(/\/$/, ""), parsed.MEDUSA_SECOND_BASE_URL),
    storefrontUrl: parsed.MEDUSA_STOREFRONT_URL.replace(/\/$/, ""),
    dbUrl: parsed.MEDUSA_DB_URL,
    adminEmail: parsed.MEDUSA_ADMIN_EMAIL,
    adminPassword: parsed.MEDUSA_ADMIN_PASSWORD,
    publishableApiKey: parsed.MEDUSA_PUBLISHABLE_API_KEY,
    stripeApiKey: parsed.STRIPE_API_KEY,
    stripeWebhookSecret: parsed.STRIPE_WEBHOOK_SECRET,
    stripePublishableKey: parsed.NEXT_PUBLIC_STRIPE_KEY,
  };
}

function buildTwentyConfig(parsed: ParsedEnv, productsRoot: string): TwentyConfig {
  return {
    id: "twenty",
    productRoot: resolveExistingDir(
      "Twenty product root",
      parsed.TWENTY_PRODUCT_DIR ?? path.join(productsRoot, "twenty-CRM"),
    ),
    baseUrl: parsed.TWENTY_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.TWENTY_DB_URL,
    email: parsed.TWENTY_EMAIL,
    password: parsed.TWENTY_PASSWORD,
    apiKey: parsed.TWENTY_API_KEY,
    imageTag: parsed.TWENTY_IMAGE_TAG,
    secondIdentity: parseSecondIdentityFlag(parsed.P4_SECOND_IDENTITY),
  };
}

function buildNextcloudConfig(parsed: ParsedEnv): NextcloudConfig {
  return {
    id: "nextcloud",
    productRoot: p4ProductRoot("nextcloud"),
    baseUrl: parsed.NEXTCLOUD_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.NEXTCLOUD_DB_URL,
    mcpUrl: parsed.NEXTCLOUD_MCP_URL.replace(/\/$/, ""),
    secondIdentity: parseSecondIdentityFlag(parsed.P4_SECOND_IDENTITY),
    mail: parseMailFlag(parsed.P4_MAIL),
  };
}

function buildOutlineConfig(parsed: ParsedEnv): OutlineConfig {
  const baseUrl = parsed.OUTLINE_BASE_URL.replace(/\/$/, "");
  return {
    id: "outline",
    productRoot: p4ProductRoot("outline"),
    baseUrl,
    dbUrl: parsed.OUTLINE_DB_URL,
    mcpUrl: `${baseUrl}/mcp`,
    secondIdentity: parseSecondIdentityFlag(parsed.P4_SECOND_IDENTITY),
  };
}

function buildSynapseConfig(parsed: ParsedEnv): SynapseConfig {
  return {
    id: "synapse",
    productRoot: p4ProductRoot("synapse"), // P3 reuses the P4 state-folder convention
    baseUrl: parsed.SYNAPSE_BASE_URL.replace(/\/$/, ""),
    dbUrl: "none:synapse", // no database the harness opens (SQLite inside the container)
    publicBaseUrl: parsed.SYNAPSE_PUBLIC_BASEURL.replace(/\/$/, ""),
    httpsPort: parsed.SYNAPSE_HTTPS_PORT,
    publicHttpsUrl: parsed.SYNAPSE_PUBLIC_HTTPS_URL.replace(/\/+$/, ""),
    tlsEnabled: parsed.SYNAPSE_TLS !== "0",
  };
}

function buildVaultwardenConfig(parsed: ParsedEnv): VaultwardenConfig {
  return {
    id: "vaultwarden",
    productRoot: p4ProductRoot("vaultwarden"), // P3 reuses the P4 state-folder convention
    baseUrl: parsed.VAULTWARDEN_BASE_URL.replace(/\/+$/, ""),
    dbUrl: "none:vaultwarden", // no database the harness opens (SQLite inside the named volume)
    publicUrl: parsed.VAULTWARDEN_PUBLIC_URL.replace(/\/+$/, ""),
    httpsPort: parsed.VAULTWARDEN_HTTPS_PORT,
  };
}

function buildOpenTodoConfig(parsed: ParsedEnv): OpenTodoConfig {
  return {
    id: "opentodo",
    productRoot: p4ProductRoot("opentodo"), // P3 reuses the P4 state-folder convention
    baseUrl: parsed.OPENTODO_BASE_URL.replace(/\/$/, ""),
    dbUrl: "none:opentodo", // no database the harness opens (embedded storage under /data)
    publicUrl: parsed.OPENTODO_PUBLIC_URL.replace(/\/$/, ""),
  };
}

function buildPenpotConfig(parsed: ParsedEnv): PenpotConfig {
  return {
    id: "penpot",
    productRoot: p4ProductRoot("penpot"),
    baseUrl: parsed.PENPOT_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.PENPOT_DB_URL,
    mcpUrl: parsed.PENPOT_MCP_URL.replace(/\/$/, ""),
    secondIdentity: parseSecondIdentityFlag(parsed.P4_SECOND_IDENTITY),
    perUserPlugin: penpotPluginOption(parsed.P4_PENPOT_PLUGIN, parsed.P4_SECOND_IDENTITY),
  };
}

function buildMattermostConfig(parsed: ParsedEnv): MattermostConfig {
  return {
    id: "mattermost",
    productRoot: p4ProductRoot("mattermost"),
    baseUrl: parsed.MATTERMOST_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.MATTERMOST_DB_URL,
    mcpUrl: parsed.MATTERMOST_MCP_URL.replace(/\/$/, ""),
    secondIdentity: parseSecondIdentityFlag(parsed.P4_SECOND_IDENTITY),
    secondPosts: mattermostPostsOption(parsed.P4_SECOND_POSTS, parsed.P4_SECOND_IDENTITY),
  };
}

function buildLiteLlmConfig(parsed: ParsedEnv): LiteLlmConfig {
  return {
    id: "litellm",
    productRoot: p4ProductRoot("litellm"),
    baseUrl: parsed.LITELLM_BASE_URL.replace(/\/$/, ""),
    dbUrl: "none://litellm", // sentinel: LiteLLM has no database in B1 (VERIFIED: it served requests with no DATABASE_URL)
    mode: parseP4LlmMode(parsed.P4_LLM_MODE),
    stubApiBase: parseStubApiBase(parsed.P4_STUB_API_BASE),
    nightlyProvider: parseP4NightlyProvider(parsed.P4_NIGHTLY_PROVIDER),
  };
}

function buildLibreChatConfig(parsed: ParsedEnv): LibreChatConfig {
  return {
    id: "librechat",
    productRoot: p4ProductRoot("librechat"),
    baseUrl: parsed.LIBRECHAT_BASE_URL.replace(/\/$/, ""),
    dbUrl: parsed.LIBRECHAT_DB_URL,
    mcpProducts: parsed.LIBRECHAT_MCP_PRODUCTS.split(",")
      .map((s) => s.trim())
      .filter((s) => s !== ""),
    models: resolveLibreChatModels(parsed.LIBRECHAT_MODELS, parseP4LlmMode(parsed.P4_LLM_MODE)),
    toolApproval: buildLibreChatToolApproval(parsed),
    mcpOauth: resolveLibreChatMcpOauth({
      flag: parsed.LIBRECHAT_MCP_OAUTH,
      mcpProducts: parsed.LIBRECHAT_MCP_PRODUCTS.split(",").map((s) => s.trim()).filter((s) => s !== ""),
      twentyBrowserBaseUrl: parsed.TWENTY_BASE_URL,
    }),
    mcpRecording: parseMcpRecordingFlag(parsed.LIBRECHAT_MCP_RECORDING),
    // Exactly "1" only. Any other value is left to the Penpot config, which refuses it (penpotPluginOption).
    penpotPlugin: parsed.P4_PENPOT_PLUGIN === "1",
  };
}

/**
 * H3. Off unless LIBRECHAT_TOOL_APPROVAL=1; rules without the flag are refused rather than ignored. allowAlways (exactly
 * LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS=1, default off) is refused without the flag and under mode dontAsk, where LibreChat
 * ignores remembered choices (packages/api/src/agents/hitl/allow.ts, isToolAllowAlwaysEnabled, v0.8.9).
 */
function buildLibreChatToolApproval(parsed: ParsedEnv): LibreChatToolApproval | null {
  const servers = parsed.LIBRECHAT_MCP_PRODUCTS.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const on = parseToolApprovalFlag(parsed.LIBRECHAT_TOOL_APPROVAL);
  const allowAlways = parseAllowAlwaysFlag(parsed.LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS);
  const rules = [parsed.LIBRECHAT_TOOL_APPROVAL_ALLOW, parsed.LIBRECHAT_TOOL_APPROVAL_DENY, parsed.LIBRECHAT_TOOL_APPROVAL_ASK, parsed.LIBRECHAT_TOOL_APPROVAL_MODE];
  if (!on) {
    if (rules.some((r) => r.trim() !== "") || allowAlways) {
      throw new Error("LIBRECHAT_TOOL_APPROVAL_NEEDS_FLAG: the approval rules and LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS need LIBRECHAT_TOOL_APPROVAL=1");
    }
    return null;
  }
  const mode = parseToolApprovalMode(parsed.LIBRECHAT_TOOL_APPROVAL_MODE);
  if (allowAlways && mode === "dontAsk") {
    throw new Error(`${LIBRECHAT_TOOL_APPROVAL_INVALID}: LIBRECHAT_TOOL_APPROVAL_ALLOW_ALWAYS=1 needs mode default or bypass; dontAsk ignores remembered choices`);
  }
  return {
    mode,
    allow: parseToolApprovalRules(parsed.LIBRECHAT_TOOL_APPROVAL_ALLOW, servers),
    deny: parseToolApprovalRules(parsed.LIBRECHAT_TOOL_APPROVAL_DENY, servers),
    ask: parseToolApprovalRules(parsed.LIBRECHAT_TOOL_APPROVAL_ASK, servers),
    allowAlways,
  };
}

function buildOpenClawConfig(parsed: ParsedEnv): OpenClawConfig {
  return {
    id: "openclaw",
    productRoot: p4ProductRoot("openclaw"),
    baseUrl: parsed.OPENCLAW_BASE_URL.replace(/\/$/, ""),
    dbUrl: "none://openclaw", // sentinel: OpenClaw has no database in B1
    responsesApi: parseOpenClawResponsesFlag(parsed.OPENCLAW_RESPONSES_API),
    channelMock: parseOpenClawChannelMockFlag(parsed.OPENCLAW_CHANNEL_MOCK),
    loopDetection: parseOpenClawLoopDetectionFlag(parsed.OPENCLAW_LOOP_DETECTION),
    webFetchAllowedHosts: parseOpenClawWebFetchHosts(parsed.OPENCLAW_WEB_FETCH_ALLOWED_HOSTS),
    webFetchPrivateNetwork: parseOpenClawWebFetchPrivateNetworkFlag(parsed.OPENCLAW_WEB_FETCH_PRIVATE_NETWORK),
    nightlyModel: resolveOpenClawNightlyModel(
      parseOpenClawNightlyModelFlag(parsed.OPENCLAW_NIGHTLY_MODEL),
      parseP4LlmMode(parsed.P4_LLM_MODE),
    ),
  };
}

let cached: HarnessConfig | undefined;

export function loadConfig(): HarnessConfig {
  if (cached) {
    return cached;
  }

  const parsed = envSchema.parse(process.env);
  const productsRoot = resolveProductsRoot(parsed.PRODUCTS_ROOT, process.cwd());

  cached = {
    productsRoot,
    cal: buildCalConfig(parsed, productsRoot),
    documenso: buildDocumensoConfig(parsed, productsRoot),
    medusa: buildMedusaConfig(parsed, productsRoot),
    twenty: buildTwentyConfig(parsed, productsRoot),
  };

  return cached;
}

/**
 * Config for one product only. Resolves PRODUCTS_ROOT and that product's root; the other products' roots
 * are not checked, so a missing sibling fork does not fail this call. Env values are still validated in full,
 * as loadConfig does. Does not write the shared cache (it holds the full config).
 */
export function loadProductConfig(id: "cal"): CalConfig;
export function loadProductConfig(id: "documenso"): DocumensoConfig;
export function loadProductConfig(id: "medusa"): MedusaConfig;
export function loadProductConfig(id: "twenty"): TwentyConfig;
export function loadProductConfig(id: "nextcloud"): NextcloudConfig;
export function loadProductConfig(id: "outline"): OutlineConfig;
export function loadProductConfig(id: "synapse"): SynapseConfig;
export function loadProductConfig(id: "opentodo"): OpenTodoConfig;
export function loadProductConfig(id: "vaultwarden"): VaultwardenConfig;
export function loadProductConfig(id: "penpot"): PenpotConfig;
export function loadProductConfig(id: "mattermost"): MattermostConfig;
export function loadProductConfig(id: "litellm"): LiteLlmConfig;
export function loadProductConfig(id: "librechat"): LibreChatConfig;
export function loadProductConfig(id: "openclaw"): OpenClawConfig;
export function loadProductConfig(id: ProductId): ProductConfig;
export function loadProductConfig(id: ProductId): ProductConfig {
  // Only the four fork products are cached (loadConfig holds them). P4 products never touch the cache.
  if (cached && isForkProductId(id)) {
    return cached[id];
  }

  const parsed = envSchema.parse(process.env);
  const productsRoot = resolveProductsRoot(parsed.PRODUCTS_ROOT, process.cwd());

  switch (id) {
    case "cal":
      return buildCalConfig(parsed, productsRoot);
    case "documenso":
      return buildDocumensoConfig(parsed, productsRoot);
    case "medusa":
      return buildMedusaConfig(parsed, productsRoot);
    case "twenty":
      return buildTwentyConfig(parsed, productsRoot);
    case "nextcloud":
      return buildNextcloudConfig(parsed);
    case "outline":
      return buildOutlineConfig(parsed);
    case "synapse":
      return buildSynapseConfig(parsed);
    case "opentodo":
      return buildOpenTodoConfig(parsed);
    case "vaultwarden":
      return buildVaultwardenConfig(parsed);
    case "penpot":
      return buildPenpotConfig(parsed);
    case "mattermost":
      return buildMattermostConfig(parsed);
    case "litellm":
      return buildLiteLlmConfig(parsed);
    case "librechat":
      return buildLibreChatConfig(parsed);
    case "openclaw":
      return buildOpenClawConfig(parsed);
    default: {
      const exhaustive: never = id;
      throw new Error(`Unknown product id: ${String(exhaustive)}`);
    }
  }
}

export function getProductConfig(id: ProductId): ProductConfig {
  return loadProductConfig(id);
}

/** Reset cached config (used by smoke dry-run after env changes). */
export function resetConfigCache(): void {
  cached = undefined;
}
