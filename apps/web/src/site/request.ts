import { InstitutionRequestCreate } from '@noti/contracts';
import { emailAtDomain, isWebmail } from '../saas';
import { asciiHost } from '../ui/domains';
import type { StringKey } from '../ui/i18n';

// intent: what the "request a space" form checks before anything is sent, kept apart from the
// component so it can be tested without a browser. The server and the database stay the authority.
// status: done | confidence: high
export type Field = 'name' | 'website' | 'email_domain' | 'contact_name' | 'contact_email' | 'role_title' | 'message';
export type Problem = { key: StringKey; values?: Record<string, string> };

/** Checks what was typed and returns the request body, or the problems by field. */
export function readRequest(raw: Record<Field, string>) {
  const problems: Partial<Record<Field, Problem>> = {};
  const name = raw.name.trim(), contactName = raw.contact_name.trim();
  const email = raw.contact_email.trim().toLowerCase();
  const domain = asciiHost(raw.email_domain.trim().replace(/^@/, ''));
  if (name.length < 2 || name.length > 200) problems.name = { key: 'requestErrName' };
  let website = raw.website.trim();
  try {
    const url = new URL(website);
    if (url.protocol !== 'https:' || !url.hostname.includes('.')) throw new Error('Not https');
    website = url.href;
  } catch {
    problems.website = { key: 'requestErrWebsite' };
  }
  if (!domain) problems.email_domain = { key: 'emailDomainInvalid' };
  else if (isWebmail(domain)) problems.email_domain = { key: 'emailDomainWebmail' };
  if (!contactName || contactName.length > 200) problems.contact_name = { key: 'requestErrContactName' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) problems.contact_email = { key: 'inviteEmailInvalid' };
  // The contact must hold a mailbox at the claimed domain (or a subdomain of it).
  else if (domain && !problems.email_domain && !emailAtDomain(email, domain))
    problems.contact_email = { key: 'requestErrEmailDomain', values: { domain } };
  if (raw.role_title.trim().length > 200) problems.role_title = { key: 'requestErrLong' };
  if (raw.message.trim().length > 2000) problems.message = { key: 'requestErrLong' };
  if (Object.keys(problems).length) return { problems };
  const parsed = InstitutionRequestCreate.safeParse({
    name, website, email_domain: domain, contact_name: contactName, contact_email: email,
    ...(raw.role_title.trim() ? { role_title: raw.role_title.trim() } : {}),
    ...(raw.message.trim() ? { message: raw.message.trim() } : {}),
  });
  if (parsed.success) return { body: parsed.data, problems };
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as Field | undefined;
    if (field && !problems[field]) problems[field] = { key: field === 'website' ? 'requestErrWebsite' : field === 'email_domain' ? 'emailDomainInvalid' : field === 'contact_email' ? 'inviteEmailInvalid' : 'problemInvalid' };
  }
  return { problems };
}
