/**
 * T8 (security-team-agent) — DAST target/RoE validation (pure logic, no I/O).
 *
 * The command layer (src/commands/security.ts) calls these before showing the
 * confirm card, and the DAST skill re-enforces the SAME rules on every request
 * (defense in depth — the worker re-resolves and re-checks, covering DNS
 * rebinding and redirect drift; spec T0.4).
 *
 * Layered policy (highest precedence first):
 *  1. Hard-deny address classes (169.254/16 metadata, 0/8, 100.64/10,
 *     multicast/reserved, IPv6 link-local/unspecified) — never probed;
 *     no RoE can permit them.
 *  2. Owner denylist (OPENCODE_TG_DAST_DENY) — beats the allowlist and the
 *     opt-ins (hostnames or IPv4 CIDRs).
 *  3. Loopback / private resolved addresses — refused unless the owner
 *     explicitly opts in (a target URL that names them, or the RoE text
 *     naming them).
 *  4. Owner allowlist (OPENCODE_TG_DAST_HOSTS) — when non-empty, the target
 *     hostname must be listed; redirect hosts must always be listed.
 *  5. Everything else (public) is allowed.
 *
 * The RoE can only tighten, never loosen, the S3 limits below.
 */

// ── S3 hard limits ──────────────────────────────────────────────────────────
/** The S3 hard limits. The RoE may only tighten these, never loosen them. */
export const DAST_DEFAULTS = {
  /** Max requests/second. */
  maxRps: 5,
  /** Per-request timeout (seconds). */
  requestTimeoutSec: 10,
  /** Total DAST run cap (minutes) — the worker stops cleanly at the cap. */
  runCapMin: 30,
  /** 5xx auto-stop window: all `burstWindow` of the last `burstWindow`. */
  burstWindow: 10,
  /** 5xx auto-stop threshold (spec S3: "10 in 10"). */
  burst5xxStop: 10,
} as const;

/** The two-step RoE confirmation window (T0.2) — unconfirmed → dast skipped. */
export const DAST_ROE_CONFIRM_TTL_MS = 10 * 60_000;

/** Methods the RoE may name beyond the GET/HEAD default. */
export const DAST_SAFE_EXTRA_METHODS = ["OPTIONS"] as const;
/** Methods the RoE must never name (write / destructive / abuse-prone). */
export const DAST_WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE", "TRACE"] as const;

// ── address classification ─────────────────────────────────────────────────

export type AddressKind = "public" | "private" | "loopback" | "deny";

function parseV4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

function v6FirstHextet(ip: string): number | null {
  const first = ip.split(":")[0];
  if (!/^[0-9a-f]{1,4}$/i.test(first)) return null;
  return parseInt(first, 16);
}

/**
 * Classify a resolved address. `deny` = never probed under any RoE (metadata
 * link-local, "this" network, CGNAT, TEST-NET/reserved, multicast, IPv6
 * link-local/unspecified). `loopback` and `private` need an explicit opt-in.
 */
export function classifyAddress(ip: string): AddressKind {
  const v4 = parseV4(ip);
  if (v4) {
    const [a, b, c] = v4;
    if (a === 0) return "deny"; // 0.0.0.0/8 "this" network
    if (a === 169 && b === 254) return "deny"; // link-local + cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return "deny"; // CGNAT
    if (a === 192 && b === 0 && c === 2) return "deny"; // 192.0.2.0/24 TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return "deny"; // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return "deny"; // 198.51.100.0/24 TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return "deny"; // 203.0.113.0/24 TEST-NET-3
    if (a >= 224) return "deny"; // multicast 224/4, reserved 240/4, 255.255.255.255
    if (a === 127) return "loopback";
    if (a === 10) return "private";
    if (a === 172 && b >= 16 && b <= 31) return "private";
    if (a === 192 && b === 168) return "private";
    return "public";
  }
  const h = v6FirstHextet(ip);
  if (h !== null) {
    if ((h & 0xffc0) === 0xfe80) return "deny"; // fe80::/10 link-local
    if ((h & 0xff00) === 0xff00) return "deny"; // ff00::/8 multicast
    if ((h & 0xfe00) === 0xfc00) return "private"; // fc00::/7 ULA
  }
  const v6 = ip.toLowerCase();
  if (v6 === "::1") return "loopback";
  if (v6 === "::" || v6 === "0:0:0:0:0:0:0:0") return "deny"; // unspecified
  if (v6.startsWith("::ffff:")) return classifyAddress(v6.slice(7)); // IPv4-mapped
  if (v6.startsWith("64:ff9b:")) return "private"; // NAT64
  if (v6.startsWith("2001:db8:")) return "deny"; // documentation
  return "public";
}

/** IPv4 CIDR / exact-IP match against one denylist entry (hostnames never match an IP). */
export function ipInCidr(ip: string, entry: string): boolean {
  const m = entry.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/);
  if (!m) return ip === entry;
  const net = parseV4(m[1]);
  const ipn = parseV4(ip);
  const bits = Number(m[2]);
  if (!net || !ipn || bits > 32) return false;
  const full = (bits + 7) >> 3;
  for (let i = 0; i < full; i++) if (net[i] !== ipn[i]) return false;
  if (bits % 8) {
    const mask = (0xff << (8 - (bits % 8))) & 0xff;
    if ((net[full] & mask) !== (ipn[full] & mask)) return false;
  }
  return true;
}

// ── RoE parsing / policy ────────────────────────────────────────────────────

/** What the RoE text says (best-effort extraction; the skill applies the full RoE). */
export interface ParsedRoe {
  /** Hostnames named in the RoE text (lowercase). */
  hosts: string[];
  /** HTTP methods named (uppercase). */
  methods: string[];
  /** The stated rate limit (rps), if any. */
  rps: number | null;
  /** The RoE explicitly names loopback (localhost / 127.x / ::1). */
  loopbackOptIn: boolean;
  /** The RoE explicitly names a private (RFC1918) address. */
  privateOptIn: boolean;
}

export function parseDastRoe(roe: string): ParsedRoe {
  const text = roe.toLowerCase();
  const hosts = [
    ...new Set(
      [...text.matchAll(/\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+(?::\d+)?\b/g)].map((m) => m[0].replace(/:\d+$/, "")),
    ),
  ];
  const methods = [...new Set([...roe.matchAll(/\b(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|TRACE)\b/gi)].map((m) => m[1].toUpperCase()))];
  const rpsMatch = roe.match(/\b(\d+(?:\.\d+)?)\s*(?:rps|req\/s|requests? per second)\b/i);
  return {
    hosts,
    methods,
    rps: rpsMatch ? Number(rpsMatch[1]) : null,
    loopbackOptIn: /\blocalhost\b/.test(text) || /\b127(?:\.\d{1,3}){3}\b/.test(text) || /::1/.test(text),
    privateOptIn:
      /\b10\.\d{1,3}\.\d{1,3}(?:\.\d{1,3})?(?:\/\d{1,2})?\b/.test(text) ||
      /\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}(?:\.\d{1,3})?(?:\/\d{1,2})?\b/.test(text) ||
      /\b192\.168\.\d{1,3}(?:\.\d{1,3})?(?:\/\d{1,2})?\b/.test(text),
  };
}

export type RoeCheck = { ok: true; roe: ParsedRoe } | { ok: false; error: string };

/**
 * Validate the RoE against the S3 hard limits — the RoE may only tighten
 * (lower the rate) or add safe methods, never loosen.
 */
export function checkDastRoe(roe: string, defaults: { maxRps: number } = DAST_DEFAULTS): RoeCheck {
  if (!roe.trim()) return { ok: false, error: "RoE text is empty" };
  const parsed = parseDastRoe(roe);
  for (const m of parsed.methods) {
    if ((DAST_WRITE_METHODS as readonly string[]).includes(m)) {
      return { ok: false, error: `RoE names ${m} — DAST is read-only (GET/HEAD only)` };
    }
    if (m !== "GET" && m !== "HEAD" && !(DAST_SAFE_EXTRA_METHODS as readonly string[]).includes(m)) {
      return { ok: false, error: `RoE names ${m}, which is not in the safe method set` };
    }
  }
  if (parsed.rps !== null) {
    if (parsed.rps <= 0) return { ok: false, error: "RoE rate limit must be > 0 rps" };
    if (parsed.rps > defaults.maxRps) {
      return { ok: false, error: `RoE rate limit ${parsed.rps} rps exceeds the S3 ceiling of ${defaults.maxRps} rps — the RoE can only tighten, never loosen` };
    }
  }
  return { ok: true, roe: parsed };
}

export interface DastLimits {
  rps: number;
  requestTimeoutSec: number;
  runCapMin: number;
  burstWindow: number;
  burst5xxStop: number;
}

/** The run's effective limits: the S3 defaults, tightened by the RoE if it states a lower rate. */
export function effectiveLimits(roeRps: number | null, defaults: typeof DAST_DEFAULTS = DAST_DEFAULTS): DastLimits {
  return {
    rps: roeRps !== null ? Math.min(roeRps, defaults.maxRps) : defaults.maxRps,
    requestTimeoutSec: defaults.requestTimeoutSec,
    runCapMin: defaults.runCapMin,
    burstWindow: defaults.burstWindow,
    burst5xxStop: defaults.burst5xxStop,
  };
}

/** The methods for the brief: GET/HEAD + any safe extras the RoE named. */
export function dastMethods(roe: ParsedRoe): string[] {
  const m = ["GET", "HEAD"];
  for (const x of roe.methods) if ((DAST_SAFE_EXTRA_METHODS as readonly string[]).includes(x) && !m.includes(x)) m.push(x);
  return m;
}

// ── resolved-host gate ──────────────────────────────────────────────────────

export interface RefusedAddress {
  address: string;
  kind: AddressKind;
  reason: string;
}

export type ResolvedCheck =
  | { ok: true; resolved: { address: string; kind: AddressKind }[] }
  | { ok: false; error: string; refused: RefusedAddress[] };

export interface HostCheckOpts {
  loopbackOptIn: boolean;
  privateOptIn: boolean;
  /** Owner denylist (hostnames or IPv4 CIDRs) — beats the allowlist and opt-ins. */
  denylist: string[];
  /** Owner allowlist (hostnames); when non-empty, the host must be listed. */
  allowlist: string[];
}

/**
 * Gate a hostname against its resolved addresses. Every resolved address must
 * clear the layered policy; one refused address refuses the host.
 */
export function checkResolvedHost(host: string, addresses: string[], opts: HostCheckOpts): ResolvedCheck {
  const fail = (error: string, refused: RefusedAddress[] = []): ResolvedCheck => ({ ok: false, error, refused });
  if (!addresses.length) return fail(`host ${host} does not resolve`);
  const h = host.toLowerCase();
  if (opts.allowlist.length && !opts.allowlist.includes(h)) return fail(`host ${h} is not on the owner allowlist`);
  if (opts.denylist.some((d) => d.toLowerCase() === h)) return fail(`host ${h} is on the denylist`);
  const refused: RefusedAddress[] = [];
  for (const address of addresses) {
    const kind = classifyAddress(address);
    if (opts.denylist.some((d) => ipInCidr(address, d))) {
      refused.push({ address, kind, reason: "denylist" });
      continue;
    }
    if (kind === "deny") {
      refused.push({ address, kind, reason: "hard-deny range (metadata/reserved)" });
      continue;
    }
    if (kind === "loopback" && !opts.loopbackOptIn) {
      refused.push({ address, kind, reason: "loopback without explicit opt-in" });
      continue;
    }
    if (kind === "private" && !opts.privateOptIn) {
      refused.push({ address, kind, reason: "private without explicit opt-in" });
      continue;
    }
  }
  if (refused.length) return fail(`${h} resolves to ${refused.length} refused address(es): ${refused.map((r) => r.address).join(", ")}`, refused);
  return { ok: true, resolved: addresses.map((address) => ({ address, kind: classifyAddress(address) })) };
}

// ── redirect gate (name-level) ──────────────────────────────────────────────

export type RedirectCheck = { ok: true; host: string } | { ok: false; error: string; host?: string };

/**
 * Name-level check of a redirect Location. The worker additionally re-resolves
 * the host and re-classifies the address before following (spec T0.4) — the
 * allowlist alone is not enough against a redirect to a different A record.
 */
export function checkRedirectLocation(location: string, allow: { hosts: string[]; denylist: string[] }): RedirectCheck {
  let u: URL;
  try {
    u = new URL(location);
  } catch {
    return { ok: false, error: `unparseable redirect Location: ${location}` };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: `redirect to non-http(s) protocol: ${u.protocol}` };
  const host = u.hostname.toLowerCase();
  if (allow.denylist.some((d) => d.toLowerCase() === host)) return { ok: false, host, error: `redirect host ${host} is on the denylist` };
  if (!allow.hosts.includes(host)) return { ok: false, host, error: `redirect host ${host} is not on the approved allowlist` };
  return { ok: true, host };
}

// ── opt-in derivation + allowlist ───────────────────────────────────────────

/** Loopback/private opt-in: the target URL names them, or the RoE names them. */
export function deriveOptIns(hostname: string, roe: ParsedRoe): { loopbackOptIn: boolean; privateOptIn: boolean } {
  const h = hostname.toLowerCase();
  const loopback = h === "localhost" || h === "::1" || classifyAddress(h) === "loopback";
  const priv = classifyAddress(h) === "private";
  return { loopbackOptIn: loopback || roe.loopbackOptIn, privateOptIn: priv || roe.privateOptIn };
}

/** The name-level allowlist: the target host + any hostnames the RoE names. */
export function allowlistFor(hostname: string, roe: ParsedRoe): string[] {
  return [...new Set([hostname.toLowerCase(), ...roe.hosts])];
}

// ── run config ──────────────────────────────────────────────────────────────

export interface DastResolvedHost {
  host: string;
  addresses: { address: string; kind: AddressKind }[];
}

/**
 * The run's DAST config — validated once at the command layer, re-checked by
 * the worker on every request. Persisted on the run (run.json, dir 0700).
 */
export interface DastRunConfig {
  /** The live target URL (http/https, validated). */
  targetUrl: string;
  /** The RoE text, verbatim (owner-confirmed). */
  roe: string;
  /** Name-level allowlist (target host + RoE-named hosts). */
  allowlist: string[];
  /** The target host's resolved addresses at validation time. */
  resolved: DastResolvedHost[];
  /** Explicit opt-ins (target URL naming them, or RoE naming them). */
  loopbackOptIn: boolean;
  privateOptIn: boolean;
  /** Methods (GET/HEAD + RoE-added safe methods). */
  methods: string[];
  /** Effective rate limit (RoE may only lower the S3 ceiling). */
  rps: number;
  /** Two-step RoE confirmation state (T0.2). */
  roeConfirmed: boolean;
  roeConfirmedBy?: number;
  roeConfirmedAt?: number;
  /** Set when dast is skipped (RoE window expired, or owner cancel). */
  skippedReason?: string;
}
