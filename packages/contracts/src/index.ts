import { z } from 'zod';

// intent: one wire vocabulary for Rust, identity and the client; status: v1 frozen.
const id = z.uuid();
const time = z.iso.datetime({ offset: true });
const text = z.string().min(1);
const httpsUrl = z.url({ protocol: /^https$/ });
const object = z.strictObject;
export const Language = z.enum(['en', 'vi']);
// intent: contract freeze for campaign noti-jev-web (2026-11-18). Owner decision: any web page may be
// evidence when Jev scores it; every web-derived item carries origin, domain, fetch time and confidence.
// status: done (frozen by coordinator) | next: backend + web workers implement | confidence: high
const probability = z.number().min(0).max(1);
export const Confidence = object({ overall: probability, school: probability, source: probability, relevance: probability, answers: probability, model: text.max(100) });
export const EvidenceOrigin = z.enum(['approved', 'web']);
export const ErrorCode = z.enum(['invalid_request', 'unauthenticated', 'forbidden', 'not_found', 'conflict', 'payload_too_large', 'unsupported_media', 'rate_limited', 'provider_unavailable', 'budget_exhausted', 'pricing_unavailable', 'core_unavailable', 'internal_error']);
export const ApiError = object({ error: object({ code: ErrorCode, message: text, request_id: id, retryable: z.boolean(), capability: z.enum(['answers', 'indexing', 'discovery', 'google', 'email', 'password', 'passkey', 'identity']).optional() }) });
export const Capability = object({ state: z.enum(['available', 'disabled', 'unavailable']), reason: z.enum(['ready', 'not_configured', 'paid_calls_disabled', 'pricing_missing', 'budget_exhausted', 'provider_failed', 'core_failed', 'no_approved_evidence', 'quota_exhausted']) });
// registration (2026-11-24): which sign-up paths exist; institution_domains adds verified university-address sign-up.
export const Registration = z.enum(['invite_only', 'institution_domains']);
export const Capabilities = object({ mode: z.enum(['disabled', 'mock', 'live']), answers: Capability, indexing: Capability, discovery: Capability, google: Capability, email: Capability, password: Capability, passkey: Capability, identity: Capability, registration: Registration.default('invite_only') });
// intent: contract freeze for campaign noti-passkey (2026-11-18). Owner decision: password + passkey sign-in
// before mail exists; an operator-delivered invitation proves the invitee's email when AUTH_INVITE_VERIFIES_EMAIL=true.
// status: done (frozen by coordinator) | next: auth + web workers implement | confidence: high
export const IdentityCapabilities = object({ identity: Capability, google: Capability, email: Capability, password: Capability, passkey: Capability, registration: Registration.default('invite_only') });
export const AccountDelete = object({ user_id: text.max(256) });
export const AccountDeleted = object({ deleted: z.literal(true) });
export const Institution = object({ id, slug: text, name: text, kind: z.enum(['school', 'personal']), domains: z.array(text.max(253)).max(20), coverage: z.enum(['none', 'synthetic_demo', 'approved_sources', 'web_discovery']) });
export const Membership = object({ institution_id: id, role: z.enum(['student', 'admin']) });
// email (2026-12-01): the signed-in address, so the account card can name it. Optional for older identity builds.
export const Session = object({ user_id: text, session_id: text, email_verified: z.literal(true), expires_at: time, email: z.email().max(254).optional() });
export const Me = object({ identity: Session, memberships: z.array(Membership), operator: z.boolean().default(false), email: z.email().nullable().default(null) });
export const PageQuery = object({ cursor: z.string().max(1024).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const Locator = object({ page: z.number().int().positive().nullable(), section: z.string().max(500).nullable(), start_char: z.number().int().nonnegative(), end_char: z.number().int().positive() });
export const Source = object({ id, institution_id: id, title: text, kind: z.enum(['pdf', 'text', 'url']), original_url: httpsUrl.nullable(), visibility: z.enum(['institution', 'admin']), current_version_id: id.nullable(), created_at: time });
export const Version = object({ id, source_id: id, institution_id: id, label: text, sha256: z.string().regex(/^[a-f0-9]{64}$/), status: z.enum(['draft', 'quarantined', 'pending_review', 'approved', 'archived', 'failed']), indexing: z.enum(['pending', 'running', 'ready', 'failed', 'disabled']), effective_from: time.nullable(), effective_until: time.nullable(), created_at: time });
/** A version waiting for an admin decision, with its document title; oldest first (council, 15 Dec 2026). */
export const ReviewItem = object({ version: Version, source_title: text });
export const ReviewQueue = object({ items: z.array(ReviewItem).max(100), total: z.number().int().nonnegative() });
export const Chunk = object({ id, institution_id: id, source_id: id, version_id: id, ordinal: z.number().int().nonnegative(), text: text.max(16000), locator: Locator, language: Language });
export const Evidence = object({ id, source_id: id, version_id: id, chunk_id: id, institution_id: id, title: text, version_label: text, locator: Locator, quote: text.max(4000), original_url: httpsUrl.nullable(), origin: EvidenceOrigin, domain: z.string().max(253).nullable(), retrieved_at: time.nullable(), confidence: Confidence.nullable() });
export const GraphEntity = object({ id, institution_id: id, kind: z.enum(['course', 'procedure', 'regulation', 'office', 'form', 'program', 'deadline', 'fee', 'topic']), label: text });
export const GraphEdge = object({ id, institution_id: id, from_entity_id: id, to_entity_id: id, relation: text.max(100), status: z.enum(['candidate', 'approved', 'rejected']), confidence: probability.nullable(), evidence: z.array(Evidence).min(1).max(10) });
export const QUESTION_MAX_CHARACTERS = 4000;
export const QUESTION_MAX_BYTES = 16000;
export const ANSWER_WAIT_MS = 155000;
const questionText = text.max(QUESTION_MAX_CHARACTERS).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/);
export const AskRequest = object({ institution_id: id, question: questionText, language: Language, conversation_id: id.optional(), discover: z.boolean().default(false) });
export const Claim = object({ text: text.max(8000), evidence_ids: z.array(id).min(1).max(20), confidence: probability.nullable() });
export const Answer = object({ id, conversation_id: id, institution_id: id, status: z.enum(['answered', 'qualified', 'abstained']), language: Language, claims: z.array(Claim).max(50), evidence: z.array(Evidence).max(50), explanation: z.string().max(4000).nullable(), question: questionText.optional(), confidence: probability.nullable(), created_at: time });
export function validateAnswer(value: unknown) {
  const answer = Answer.parse(value);
  const evidenceIds = new Set(answer.evidence.map(e => e.id));
  if (evidenceIds.size !== answer.evidence.length || answer.evidence.some(e => e.institution_id !== answer.institution_id || e.locator.end_char <= e.locator.start_char || (e.locator.page === null && !e.locator.section)) || answer.claims.some(c => c.evidence_ids.some(ref => !evidenceIds.has(ref)))) throw new Error('Invalid evidence references');
  if (answer.status === 'abstained' ? answer.claims.length !== 0 || !answer.explanation : answer.claims.length === 0) throw new Error('Invalid answer status');
  return answer;
}
export const FeedbackRequest = object({ answer_id: id, category: z.enum(['unsupported', 'incorrect', 'outdated', 'other']), evidence_id: id.optional(), comment: z.string().max(2000).optional() });
export const Feedback = object({ id, institution_id: id, answer_id: id, category: FeedbackRequest.shape.category, evidence_id: id.nullable(), comment: z.string().max(2000).nullable(), status: z.enum(['open', 'reviewed', 'resolved']), created_at: time });
export const SourceCreate = object({ title: text.max(300), kind: Source.shape.kind, original_url: httpsUrl.optional(), visibility: Source.shape.visibility });
export const VersionCreate = object({ label: text.max(100), effective_from: time.nullable(), effective_until: time.nullable(), language: Language.default('en') });
export const VersionAction = object({ action: z.enum(['approve', 'archive', 'retry_index']), expected_status: Version.shape.status });
export const Job = object({ id, institution_id: id, version_id: id, state: z.enum(['queued', 'running', 'succeeded', 'failed', 'disabled']), error_code: ErrorCode.nullable() });
export const SearchRequest = object({ institution_id: id, query: questionText, language: Language, limit: z.number().int().min(1).max(20).default(10) });
export const Budget = object({ month: z.string().regex(/^\d{4}-\d{2}$/), cap_micro_usd: z.literal(50000000), spent_micro_usd: z.number().int().nonnegative(), reserved_micro_usd: z.number().int().nonnegative(), currency: z.literal('USD') });
export const Health = object({ status: z.enum(['ok', 'degraded', 'unavailable']), contract_version: z.literal('1') });
export const InvitationCheck = object({ token: text.max(256), email: z.email() });
export const InvitationValid = object({ valid: z.literal(true) });
export const InvitationRedeem = object({ token: text.max(256), user_id: text, email: z.email(), email_verified: z.literal(true) });
export const PublicInvitationRedeem = object({ token: text.max(256) });
export const FeedbackAction = object({ status: Feedback.shape.status });
export const page = <T extends z.ZodType>(item: T) => object({ items: z.array(item), next_cursor: z.string().nullable() });
export const Conversation = object({ id, institution_id: id, created_at: time });
export const ConversationPage = page(Conversation);
export const GraphEntityCreate = object({ kind: GraphEntity.shape.kind, label: text.max(300) });
export const GraphEdgeCreate = object({ from_entity_id: id, to_entity_id: id, relation: text.max(100), evidence_chunk_id: id });
export const GraphEdgeAction = object({ status: z.enum(['approved', 'rejected']) });
export const Discovery = object({ title: text, url: httpsUrl, discovered_at: time });
// Cached web page (TinyFish fetch). Stale after 7 days; the next use re-fetches it.
export const WebDocument = object({ id, institution_id: id, url: httpsUrl, final_url: httpsUrl, domain: text.max(253), title: text.max(500), language: Language.nullable(), fetched_at: time, stale_after: time, sha256: z.string().regex(/^[a-f0-9]{64}$/), state: z.enum(['fresh', 'stale', 'failed']), source_id: id.nullable(), confidence: Confidence.nullable() });
export const WebDocumentPage = page(WebDocument);
export const WebDocumentAction = object({ action: z.enum(['promote', 'refresh', 'block']) });
export const InstitutionDomains = object({ domains: z.array(text.max(253)).min(1).max(20) });
export const DiscoveryPage = object({ items: z.array(Discovery), next_cursor: z.null() });
export const ChunkPage = page(Chunk);
export const FeedbackContext = object({ feedback: Feedback, question: z.string().max(4000), answer: Answer });
// intent: self-serve SaaS contract (owner decision 2026-11-24): invitee sees a locked address, admins
//         manage members/invitations/email domains, universities request a space, operators decide.
// status: frozen by P0 before the SaaS campaign; endpoints are listed in docs/contracts/api.md.
const emailDomain = z.string().max(253).regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/);
const lowerEmail = z.email().max(254).transform(v => v.trim().toLowerCase());
export const Role = z.enum(['student', 'admin']);
/** POST /api/v1/invitations/preview: what the holder of a valid, unexpired, unrevoked token may see. */
export const InvitationPreviewRequest = object({ token: text.max(256) });
// account_exists lets the screen choose 'set a password' vs 'sign in to accept' (only the token holder can ask).
export const InvitationPreview = object({ email: z.email().nullable(), institution_name: text.max(200), role: Role, expires_at: time, account_exists: z.boolean() });
export const InvitationCreate = object({ email: lowerEmail, role: Role, expires_hours: z.number().int().min(1).max(168).default(72) });
export const InvitationSummary = object({ id, email: z.email().nullable(), role: Role, created_at: time, expires_at: time, redeemed_at: time.nullable(), revoked_at: time.nullable(), state: z.enum(['pending', 'redeemed', 'expired', 'revoked']) });
/** Admins get the link once so they can hand it over when mail is unavailable; it is never listed again. */
export const InvitationCreated = object({ invitation: InvitationSummary, link: z.url(), emailed: z.boolean() });
/** Resend rotates the token; the new link is returned so a mail outage never strands the invitee. */
export const InvitationResent = object({ emailed: z.boolean(), link: z.url() });
export const Member = object({ user_id: text.max(512), email: z.email().nullable(), name: z.string().max(200).nullable(), role: Role, revoked: z.boolean() });
export const MemberUpdate = object({ role: Role.optional(), revoked: z.literal(true).optional() }).refine(v => v.role !== undefined || v.revoked !== undefined, 'Nothing to change');
/** Only verified domains admit self sign-up; verification is by operator or by an approved request. */
export const EmailDomain = object({ domain: emailDomain, created_at: time, verified: z.boolean() });
export const EmailDomainCreate = object({ domain: emailDomain });
/** Operator review item: the domain plus the school that claimed it. */
export const OperatorEmailDomain = object({ domain: emailDomain, created_at: time, verified: z.boolean(), institution_id: id, institution_name: text.max(200) });
export const InstitutionRequestCreate = object({ name: text.min(2).max(200), website: httpsUrl, email_domain: emailDomain, contact_name: text.max(200), contact_email: lowerEmail, role_title: z.string().trim().max(200).optional(), message: z.string().trim().max(2000).optional() });
export const InstitutionRequestReceived = object({ id, status: z.literal('pending') });
export const InstitutionRequest = object({ id, name: text, website: httpsUrl, email_domain: emailDomain, contact_name: text, contact_email: z.email(), role_title: z.string().nullable(), message: z.string().nullable(), status: z.enum(['pending', 'approved', 'rejected']), institution_id: id.nullable(), created_at: time, decided_at: time.nullable(), decision_reason: z.string().nullable() });
/** Approve creates the institution, its email domain and an admin invitation mailed to the contact. */
// The decision reply. An approval also reports its first admin invitation, like invitation create, so the
// operator can hand the link over when mail fails (code review 16 Dec 2026, M2). A rejection has neither field.
export const InstitutionRequestDecided = InstitutionRequest.extend({ emailed: z.boolean().optional(), link: z.url().optional() });
export const InstitutionRequestDecision = object({ decision: z.enum(['approve', 'reject']), slug: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/).optional(), reason: z.string().trim().max(1000).optional() });
/** POST /api/v1/registration/eligibility: public, rate limited; only verified school domains answer eligible. */
export const EligibilityRequest = object({ email: lowerEmail });
export const Eligibility = object({ eligible: z.boolean(), institution_name: z.string().max(200).nullable() });
export const Operator = object({ operator: z.literal(true) });
// Internal (auth ⇄ api, bearer INTERNAL_AUTH_SECRET, loopback only).
export const DomainCheck = object({ email: lowerEmail });
export const DomainMatch = object({ institution_id: id, institution_name: text.max(200) });
export const DomainJoin = object({ user_id: text.max(512), email: lowerEmail, email_verified: z.literal(true) });
export const InvitationMail = object({ email: lowerEmail, link: z.url(), institution_name: text.max(200), role: Role, expires_at: time, language: Language.default('en') });
// By id (member lists) or by email (invitation preview account_exists); at least one key, 100 max each.
export const UserLookup = object({ user_ids: z.array(text.max(512)).max(100).default([]), emails: z.array(lowerEmail).max(100).default([]) }).refine(v => v.user_ids.length + v.emails.length > 0, 'Nothing to look up');
export const UserLookupResult = object({ users: z.array(object({ user_id: text.max(512), email: z.email(), name: z.string().max(200).nullable() })).max(100) });

export const Schemas = { EligibilityRequest, Eligibility, Role, InvitationPreviewRequest, InvitationPreview, InvitationCreate, InvitationSummary, InvitationCreated, InvitationResent, Member, MemberUpdate, EmailDomain, EmailDomainCreate, InstitutionRequestCreate, InstitutionRequestReceived, InstitutionRequest, InstitutionRequestDecided, InstitutionRequestDecision, Operator, DomainCheck, DomainMatch, DomainJoin, InvitationMail, UserLookup, UserLookupResult, MemberPage: page(Member), InvitationPage: page(InvitationSummary), EmailDomainPage: page(EmailDomain), OperatorEmailDomain, OperatorEmailDomainPage: page(OperatorEmailDomain), InstitutionRequestPage: page(InstitutionRequest), Confidence, WebDocument, WebDocumentPage, WebDocumentAction, InstitutionDomains, ChunkPage, FeedbackContext, IdentityCapabilities, AccountDelete, AccountDeleted, Conversation, ConversationPage, GraphEntityCreate, GraphEdgeCreate, GraphEdgeAction, Discovery, DiscoveryPage, ApiError, Capabilities, Institution, Membership, Session, Me, PageQuery, Locator, Source, Version, Chunk, Evidence, GraphEntity, GraphEdge, AskRequest, Answer, FeedbackRequest, Feedback, SourceCreate, VersionCreate, VersionAction, Job, SearchRequest, Budget, Health, InvitationCheck, InvitationValid, InvitationRedeem, PublicInvitationRedeem, FeedbackAction, InstitutionPage: page(Institution), ReviewItem, ReviewQueue, SourcePage: page(Source), VersionPage: page(Version), FeedbackPage: page(Feedback), EvidencePage: page(Evidence), AnswerPage: page(Answer), GraphEdgePage: page(GraphEdge) };
export type AskInput = z.infer<typeof AskRequest>;
export type AnswerOutput = z.infer<typeof Answer>;
