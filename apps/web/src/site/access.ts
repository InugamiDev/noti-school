import { fill, t } from '../ui/i18n';
import type { Lang } from '../ui/format';

// intent: public pages describe access from what the server reports, never from memory: how
// accounts are made (capabilities.registration) and which sign-in methods are available. A method
// that is not configured (Google, in the pilot) is not named anywhere.
// status: done | confidence: high
export type Registration = 'invite_only' | 'institution_domains';
export type Method = 'password' | 'passkey' | 'google';
export type Access = { registration: Registration; methods: readonly Method[] };

const methodKey = { password: 'accessMethodPassword', passkey: 'accessMethodPasskey', google: 'accessMethodGoogle' } as const;

/** "Sign in with your email and password or a passkey." Empty when no method is known to be available. */
export function methodsLine(lang: Lang, methods: readonly Method[]) {
  if (!methods.length) return '';
  const names = methods.map((method) => t(lang, methodKey[method]));
  const last = names.pop()!;
  const list = names.length ? `${names.join(', ')} ${t(lang, 'accessOr')} ${last}` : last;
  return fill(t(lang, 'accessMethods'), { methods: list });
}
/** Picks the wording for the current registration mode. */
export const byRegistration = <T,>(access: Access, invite: T, domains: T) =>
  access.registration === 'institution_domains' ? domains : invite;
