import { parseEnvironment } from '../../../packages/contracts/src/env.js';

export function readConfig(input: Record<string, string | undefined>) {
  // intent: university-email sign-up stays off in production until the 16 Dec 2026 review items are built:
  // C1 (a pre-registered password survives the owner's verification), M5 (one visitor spends the day's
  // verification mail) and Turnstile. Checked first, so no other setting can hide the reason.
  // Tests and the demo still exercise the mode outside production.
  // status: blocked on C1 option A, Turnstile key, M5 allowance design | confidence: high
  if (input.NODE_ENV === 'production' && input.REGISTRATION_MODE === 'institution_domains') {
    throw new Error('REGISTRATION_MODE=institution_domains is not allowed in production until the C1/M5 fixes ship');
  }
  const config = parseEnvironment(input, 'auth');
  const expected = config.env.NODE_ENV === 'production' ? 'https://noti.school' : 'http://localhost:3000';
  if (config.env.APP_ORIGIN !== expected) throw new Error('Auth origin is not approved');
  if (input.BETTER_AUTH_TRUSTED_ORIGINS) throw new Error('Additional auth origins are not allowed');
  if (input.BETTER_AUTH_TELEMETRY || input.BETTER_AUTH_TELEMETRY_ENDPOINT) throw new Error('Auth telemetry environment overrides are not allowed');
  return config;
}
export type Config = ReturnType<typeof readConfig>;
