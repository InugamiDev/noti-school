import { z } from 'zod';

const optional = z.string().trim().min(1).optional();
const boolean = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');
// Mirrors apps/api config.rs: plain ASCII decimals only (no sign, exponent, hex or whitespace).
const decimalInteger = (min: number, max: number, fallback: number) =>
  z.string().regex(/^[0-9]+$/).default(String(fallback)).pipe(z.coerce.number<string>().int().min(min).max(max));
const decimalProbability = (fallback: number) =>
  z.string().regex(/^[0-9]+(\.[0-9]+)?$/).default(String(fallback)).pipe(z.coerce.number<string>().min(0).max(1));
export const Environment = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ORIGIN: z.url().default('http://localhost:3000'),
  DATABASE_URL: optional,
  AUTH_DATABASE_URL: optional,
  BETTER_AUTH_SECRET: optional,
  INTERNAL_AUTH_SECRET: optional,
  // Fixed loopback ports. NODE_ENV=test alone may move them (other loopback ports >= 1024) so suites can
  // run on the HomeLab beside the live stack; parseEnvironment enforces the defaults everywhere else.
  API_BIND_ADDRESS: z.string().default('127.0.0.1:3810'),
  AUTH_BIND_HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  AUTH_PORT: z.string().default('3811'),
  AUTH_INTERNAL_URL: z.string().default('http://127.0.0.1:3811'),
  API_INTERNAL_URL: z.string().default('http://127.0.0.1:3810'),
  AI_LIVE_CALLS_ENABLED: boolean,
  EVIDENCE_PROVIDER: z.enum(['openai', 'jev']).default('openai'),
  // Final per-claim check: block = independent Jev check, off = none. Unset keeps the legacy provider check.
  CLAIM_CHECK: z.enum(['off', 'block']).optional(),
  AI_MODE: z.enum(['disabled', 'mock', 'live']).default('disabled'),
  AI_MONTHLY_BUDGET_USD: z.literal('50').default('50'),
  OPENAI_API_KEY: optional,
  TYPESAFE_API_KEY: optional,
  OPENAI_CHAT_MODEL: optional,
  OPENAI_EMBEDDING_MODEL: z.literal('text-embedding-3-small').default('text-embedding-3-small'),
  EMBEDDING_DIMENSIONS: z.literal('1536').default('1536'),
  // Exact pinned Jev models (docs.typesafe.ai/models, consulted 2026-11-18); no aliases.
  JEV_MODEL: z.enum(['jev-1.14.0', 'jev-1.13.0']).default('jev-1.14.0'),
  TINYFISH_API_KEY: optional,
  TINYFISH_DAILY_SEARCH_LIMIT: decimalInteger(1, 12000, 1000),
  TINYFISH_DAILY_FETCH_LIMIT: decimalInteger(1, 1000, 300),
  // Per institution (school or personal space) per UTC day, in addition to the global limits above.
  TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE: decimalInteger(1, 12000, 200),
  TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE: decimalInteger(1, 1000, 60),
  WEB_EVIDENCE_MIN_CONFIDENCE: decimalProbability(0.6),
  GRAPH_AUTO_APPROVE: decimalProbability(0.9),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: optional,
  SMTP_PASSWORD: optional,
  SMTP_FROM: z.email().optional(),
  SMTP_TLS_MODE: z.enum(['starttls', 'implicit']).default('starttls'),
  // Per-phase SMTP timeouts (RFC 5321 4.5.3.2: per-command, never one deadline for the whole transaction).
  // Defaults are judgement from the 16 Dec 2026 HomeLab measurement (TLS 4.3 s, DATA reply ~4.5 s), not tuning.
  SMTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
  SMTP_GREETING_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
  SMTP_SOCKET_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  // Owner decision 2026-11-24 (self-serve SaaS): 'institution_domains' also lets a verified address at an
  // institution's registered email domain sign up and join as a student. Admins only ever by invitation.
  REGISTRATION_MODE: z.enum(['invite_only', 'institution_domains']).default('invite_only'),
  // 'cloudflare': the service sits behind the noti-school Cloudflare Tunnel (loopback peer), so the visitor
  // address is CF-Connecting-IP, trusted only when the TCP peer is loopback. 'none' uses the socket peer.
  TRUSTED_PROXY: z.enum(['none', 'cloudflare']).default('none'),
  // With TRUSTED_PROXY=cloudflare, CF-Connecting-IP is trusted only on requests carrying
  // X-Noti-Edge: EDGE_SECRET, which the HomeLab edge adds solely on its cloudflared-only listener
  // (a loopback peer alone proves nothing: SSH tunnels and other local processes are loopback too).
  EDGE_SECRET: optional,
  // Owner decision 2026-11-18: when true, a valid invitation handed to the invitee by the operator counts as
  // proof of that email, so invite-only password sign-up works without SMTP. Off by default.
  AUTH_INVITE_VERIFIES_EMAIL: z.enum(['true', 'false']).default('false'),
  // Owner decision 2026-11-19: password-only sign-in for the pilot. Passkeys stay built but off unless 'true'.
  AUTH_PASSKEYS: z.enum(['true', 'false']).default('false'),
  WEB_DIST_DIR: z.string().default('./apps/web/dist'),
  UPLOAD_DIR: z.string().default('./data/uploads'),
});

export function databaseTarget(
  raw: string,
  role: 'api' | 'auth' | 'migrator' | 'auth_migrator',
  testOnly = false,
) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid database URL');
  }
  const db = url.pathname.slice(1);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    (db !== 'noti_school' && !/^noti_school_test_[a-z0-9_]{1,40}$/.test(db)) ||
    (testOnly && !db.startsWith('noti_school_test_')) ||
    url.username !== `noti_school_${role}` ||
    !url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Database isolation guard rejected target');
  return { database: db, role: url.username, host: url.hostname, port: url.port || '5432' };
}

export function parseEnvironment(
  input: Record<string, string | undefined>,
  service: 'api' | 'auth' | 'combined' = 'combined',
) {
  if (
    Object.keys(input).some(
      (k) => k.startsWith('VITE_') && /KEY|SECRET|PASSWORD|DATABASE|TOKEN/i.test(k),
    )
  )
    throw new Error('Server credentials must not use VITE_ variables');
  const env = Environment.parse(
    Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v === '' ? undefined : v])),
  );
  const origin = new URL(env.APP_ORIGIN);
  if (
    origin.origin !== env.APP_ORIGIN ||
    origin.username ||
    origin.password ||
    (env.NODE_ENV === 'production'
      ? origin.protocol !== 'https:'
      : !['http:', 'https:'].includes(origin.protocol))
  )
    throw new Error('APP_ORIGIN must be an exact allowed origin');
  const loopbackPort = (value: string) => /^[0-9]{4,5}$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535;
  const ports =
    env.NODE_ENV === 'test'
      ? /^127\.0\.0\.1:[0-9]{4,5}$/.test(env.API_BIND_ADDRESS) && loopbackPort(env.API_BIND_ADDRESS.split(':')[1]!) &&
        loopbackPort(env.AUTH_PORT) && env.AUTH_INTERNAL_URL === `http://127.0.0.1:${env.AUTH_PORT}` &&
        env.API_INTERNAL_URL === `http://${env.API_BIND_ADDRESS}`
      : env.API_BIND_ADDRESS === '127.0.0.1:3810' && env.AUTH_PORT === '3811' &&
        env.AUTH_INTERNAL_URL === 'http://127.0.0.1:3811' && env.API_INTERNAL_URL === 'http://127.0.0.1:3810';
  if (!ports) throw new Error('Service ports must be the fixed loopback ports outside tests');
  if (env.TRUSTED_PROXY === 'cloudflare' && (!env.EDGE_SECRET || env.EDGE_SECRET.length < 32))
    throw new Error('TRUSTED_PROXY=cloudflare requires EDGE_SECRET of at least 32 characters');
  // Test mode may move ports and relax cookies, so it must never touch live data or a public origin.
  if (env.NODE_ENV === 'test') {
    if (!['localhost', '127.0.0.1'].includes(origin.hostname)) throw new Error('Test mode requires a loopback APP_ORIGIN');
    if (env.DATABASE_URL) databaseTarget(env.DATABASE_URL, 'api', true);
    if (env.AUTH_DATABASE_URL) databaseTarget(env.AUTH_DATABASE_URL, 'auth', true);
  }
  if (env.NODE_ENV === 'production' && env.AI_MODE === 'mock')
    throw new Error('Mock mode is forbidden in production');
  if (env.AI_LIVE_CALLS_ENABLED !== (env.AI_MODE === 'live'))
    throw new Error('Live mode and paid-call switch must agree');
  if (env.DATABASE_URL) databaseTarget(env.DATABASE_URL, 'api');
  if (env.AUTH_DATABASE_URL) databaseTarget(env.AUTH_DATABASE_URL, 'auth');
  for (const secret of [env.BETTER_AUTH_SECRET, env.INTERNAL_AUTH_SECRET])
    if (secret && secret.length < 32)
      throw new Error('Configured service secrets require at least 32 characters');
  const identity =
    service === 'api'
      ? !!env.INTERNAL_AUTH_SECRET
      : !!(env.AUTH_DATABASE_URL && env.BETTER_AUTH_SECRET && env.INTERNAL_AUTH_SECRET);
  const providers = !!(
    env.OPENAI_API_KEY &&
    env.OPENAI_CHAT_MODEL &&
    (env.EVIDENCE_PROVIDER === 'openai' || env.TYPESAFE_API_KEY)
  );
  // Discovery additionally needs TinyFish and Jev (confidence scoring), whatever EVIDENCE_PROVIDER is.
  const discovery = providers && !!env.TINYFISH_API_KEY && !!env.TYPESAFE_API_KEY;
  return {
    env,
    configured: {
      identity,
      core: identity && (service === 'auth' || !!env.DATABASE_URL),
      providers,
      discovery,
      google: identity && !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      email: identity && !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && env.SMTP_FROM),
      // Password sign-up needs a way to prove the email: working mail, or operator-delivered invitations.
      password: identity && (!!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && env.SMTP_FROM) || env.AUTH_INVITE_VERIFIES_EMAIL === 'true'),
      // WebAuthn relying party is derived from APP_ORIGIN (localhost in development, noti.school in production).
      // Off by default (owner decision 2026-11-19); AUTH_PASSKEYS=true turns the built passkey flow back on.
      passkey: identity && env.AUTH_PASSKEYS === 'true',
    },
  };
}
