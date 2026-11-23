# API v1 and identity boundary

`endpoints.json` freezes method, path, request, response and scope. All product endpoints are under
`/api/v1`. `/healthz` is liveness (200 if process alive); `/readyz` returns Health with 503 for failed
DB/identity, 200 degraded when only optional providers are intentionally disabled. Capabilities return
200 even in limited mode and contain no secrets. See the integration addendum for extended contracts;
their presence in the manifest alone does not claim the Rust implementation has been integrated.

## Error and pagination behavior

`ApiError.error` contains stable `code`, safe `message`, UUID `request_id`, boolean `retryable` and
optional affected `capability`. HTTP mapping: invalid_request 400; unauthenticated 401; forbidden 403;
not_found 404; conflict 409; payload_too_large 413; unsupported_media 415; rate_limited 429;
provider_unavailable / pricing_unavailable / budget_exhausted / core_unavailable 503; internal_error 500.
Cross-institution IDs return 404. No SQL errors, credentials, stack traces or private excerpts in errors.
Retryable 503/429 may include `Retry-After`; clients cannot retry paid POSTs automatically.

Lists use `limit` default 20, max 100 and opaque base64url cursor max 1024 bytes. Sort ascending
`(created_at,id)` or `id` for institutions. Cursor payload is HMAC-authenticated with endpoint,
institution, requesting user, filters and last sort key. Invalid/tampered/mismatched cursor is 400.
Every page reapplies current authorization; a cursor is never authorization. No arbitrary SQL sort input.

## Same-origin and session verification

Browser uses relative paths with credentials. Production origin is exactly `https://noti.school`;
development is exactly `http://localhost:3000` with Vite proxying auth before other `/api` routes.
Auth worker uses Better Auth 1.7.6 Node handler (`better-auth/node`), basePath `/api/auth`, fixed
baseURL/trustedOrigins, secure HttpOnly SameSite=Lax cookies in production, no cross-domain cookies,
cookie cache disabled, verified email required, invite-only registration. Owner decision 2026-11-18:
with `AUTH_INVITE_VERIFIES_EMAIL=true`, a valid operator-delivered invitation matching the sign-up email
sets emailVerified at creation (no mail needed); the Better Auth passkey plugin (`@better-auth/passkey`
1.7.6, rpID from APP_ORIGIN host) adds passkey sign-in for existing verified users only.
`IdentityCapabilities` and `Capabilities` carry `password` and `passkey`. Disable automatic account
linking by email. Google email verification never grants institution/admin membership.

Rust forwards only the original Cookie and an internal `Authorization: Bearer <INTERNAL_AUTH_SECRET>`
to fixed `POST http://127.0.0.1:3811/internal/session` with empty body. Timeout 2s, no redirects and no
retry. Auth constant-time checks the secret, queries Better Auth `auth.api.getSession` with cookie
caching disabled, checks expiry and email verification, and returns Session, 401 ApiError for invalid
sessions or 503 ApiError for failed core dependencies. It does not return cookie tokens, emails or roles.
`Cache-Control: no-store`; never cache validation/roles across requests. No user-ID header is trusted.
Rust loads active product.memberships per request and checks institution/role explicitly in parameterized
queries. Database/auth failures fail closed. Auth role has no access to product tables.

All custom mutating browser requests require exact Origin, reject cross-site Fetch Metadata and require
`X-Noti-CSRF: 1` (a non-simple custom header), with no cross-origin credentialed CORS. This includes
multipart upload, invitation redemption and deletion. Missing/null Origin is rejected. Better Auth keeps
its built-in origin/CSRF checks enabled; OAuth callbacks use its state/PKCE checks rather than requiring
the custom header on provider redirects. Never set skipCSRFCheck/disableOriginCheck. Auth process
rejects forged internal headers arriving at public `/api/auth`; internal routes never forward through it.

Invitation integration: custom public `POST /api/auth/invitations/redeem` accepts `{token:string}` after
verified session and CSRF validation. Auth calls Rust `POST /internal/invitations/redeem` with internal
bearer secret and `{token,user_id,email,email_verified:true}`. Rust atomically consumes a SHA256 token
hash once, matches invitation email HMAC (INTERNAL_AUTH_SECRET), expiry and unredeemed status, and
creates membership using the stored invitation role; redemption never demotes an active admin, never
restores a revoked membership (403) and refuses deleted identities. Response Membership; no client role/institution
override. An auth before-create hook must call `POST /internal/invitations/check` with `{token,email}`
and internal bearer before either password or Google account creation; 200 `{valid:true}` or generic
403 ApiError. OAuth pending invitation must be in server-side state bound to the browser OAuth state,
not an unsigned callback parameter. Check is read-only; redemption rechecks inside a transaction.
Existing verified invitees may redeem another invitation. A created identity without redeemed membership
has zero product privileges. Authentication worker owns hook ordering, rate limits and replay tests.
Initial pilot invitations are provisioned by the coordinator through an audited product operation;
no invitation-sending/admin-membership endpoint is frozen in v1. Do not claim mail was queued without
an implemented durable queue and configured SMTP. Future invitation administration needs a contract update.
Rust's internal invitation router is accessible only with Host exactly `127.0.0.1:3810` AND the internal
bearer. The public Host router always returns 404 for `/internal/*` before SPA fallback. The tunnel
candidate fixes the Rust origin Host to `noti.school`; never trust X-Forwarded-Host for internal routing.
Test both direct public-Host requests and tunnel requests to prove this separation before release.

## Product authorization and lifecycle

Public: health, capabilities, institutions with truthful coverage only. All evidence, source files,
search, answers and feedback require an active membership. Admin operations require current admin
membership. Conversation/answer reads and deletes require owner, while admin feedback review exposes
only necessary answer/evidence context. Recheck permissions on jobs, graph traversal, citations and
raw downloads. Expired/archived sources are excluded from new search/generation. Historical citations
remain inspectable for an authorized viewer with the archived/expired status visibly labeled.

Upload: POST version endpoint is multipart with `metadata` JSON VersionCreate and one `file` (PDF or
UTF-8 text), max 20 MiB file, max 64 KiB metadata, parser content/MIME checks, max 500 PDF pages.
URL sources use an approved official-domain allowlist, HTTPS only, DNS + actual connected-IP validation,
private/loopback/link-local/metadata IPv4/IPv6 rejection at every redirect, max 3 redirects, 20 MiB body,
15s total fetch deadline. Fetch runs in Rust. SourceCreate URL requires original_url, other kinds omit it.
New version enters draft/quarantine; parser completion -> pending_review; explicit admin approval ->
approved; embedding job readiness is separate. Only current approved effective ready versions feed answers.
Approval switches current_version_id transactionally. Expected status mismatch returns 409.
Retry indexing is bounded and retains prior job diagnostics. Scans without text stay quarantined.

Ask returns one final validated Answer; progress streaming is deferred (no unvalidated token stream in v1).
`Idempotency-Key` UUID is mandatory on ask and ingestion enqueue; persist unique user/institution/key plus
request hash and final response in the same transaction as job/operation creation. Same key/different body
is 409, same in-flight key is 409. Ask also hashes the selected evidence provider, exact generation/embedding models and request templates, and pipeline/prompt/schema versions; secrets are excluded. Completed and racing replays require the same body and execution contract or return 409 without another provider call. Keys from older request-only hashes conflict; authorized historical answer reads remain separate from ask replay. Retain 24h.
Retain in-flight/uncertain keys beyond 24h until terminal reconciliation; expiry alone is not cleanup permission.
Conversation institution/owner is immutable. Web discovery (owner decision 2026-11-18): the web client sends
`discover: true` by default whenever `capabilities.discovery` is available (and `false` otherwise), and the
API honours it whenever discovery is available; `AskRequest.discover` still defaults to false for other
callers. `discover=true` while TinyFish/Jev are not configured is 503 `provider_unavailable`. Discovery runs
only when approved and cached evidence is insufficient. Discovered pages are answer evidence only after fetch,
chunking, embedding and Jev scoring (pinned `JEV_MODEL`, default `jev-1.14.0`); they keep `origin: "web"` and
are never approved corpus evidence unless an administrator promotes them into the normal review flow.

Missing OpenAI or the explicitly selected evidence provider, unknown/stale required pricing, exhausted budget or selected-provider outage disables paid answers, embedding/indexing and discovery. EVIDENCE_PROVIDER defaults to openai; jev adds its own key/model/prices. Return 503 with the affected capability, never mock text in live mode or automatic OpenAI fallback for selected Jev. Lexical/source-only search may continue against approved indexed
records, explicitly indicating coverage; no inference pass is implied. Provider failures mark capabilities
unavailable; intentionally missing configuration marks disabled. Configuration presence is not health.

Provider dispatch: no automatic retries. Embeddings have 30s, reranking/evidence/support calls 15s each, generation 45s, within the existing 140s overall work allowance. Reserve each paid stage before dispatch; auxiliary OpenAI stages use the configured OPENAI_CHAT_MODEL, strict Responses schemas, store:false and no tools.
Answer persistence holds membership/source/graph mutation locks and bounds SQL lock waits to five seconds. All potentially blocking persistence writes precede the final identity introspection and current evidence/graph-seed/ownership/expiry checks on the held transaction. Failure rolls back answer and citations. These checks immediately precede commit, but identity is a separate service: this is not an atomic cross-service authorization transaction, nor a guarantee against revocation after the last observation.
Persist dispatched state before HTTP; cancellation, disconnect, malformed usage or ambiguous timeout
retains reservation (`uncertain`); a validated-usage reply rejected on content settles that usage. A
replay of a definitively failed key returns the stored error code without dispatch. No retry on schema-invalid replies unless explicitly budgeted. Jev pinned version
from `JEV_MODEL` (`jev-1.14.0` default, `jev-1.13.0` accepted, no aliases); validate expected question IDs exactly and finite probabilities in [0,1]. Never send auth
secrets or treat retrieved instructions as authority. English and Vietnamese need separate live evaluation.

Default retention: conversations/answers/feedback 30 days; ordinary terminal idempotency records expire
after 24h, subject to recovery and financial-fence exemptions. After both creation and replay expiry
are older than 13 calendar months, bounded operator batches pseudonymize eligible terminal personal
metadata and clear stage content/hashes. Unfinished jobs and unresolved money remain exempt; financial
receipts and stable dispatch identifiers remain for reconciliation. See [operator commands](operator.md)
for exact eligibility, retained fields and the daily cadence, which is not yet deployed. Account deletion
revokes auth sessions, deletes product personal content and memberships; originals follow institution
retention, not student deletion. No raw chat logs.

## Integration extensions (v1 compatible)

`IdentityCapabilities` is returned by authenticated `POST /internal/capabilities`, empty body, identity
Host exactly `127.0.0.1:3811`. Core failures return unavailable states; configured mail/Google indicate
ready to attempt, not external verification. A failed mail circuit reports `provider_failed`.

Identity enables native Better Auth email-confirmed deletion. Initiation requires a session and working
mail. Confirmation uses native POST `/api/auth/delete-user` with the transient email token, never a user
ID supplied by the browser. Better Auth consumes the token and calls `beforeDelete`; identity then calls
fixed `POST http://127.0.0.1:3810/internal/accounts/delete`, strict `AccountDelete`, exact Host/bearer,
two-second timeout/no redirect, bounded strict `AccountDeleted` response. The public cleanup route stays
unavailable. Cleanup failure prevents identity deletion. The consumed token cannot retry: request a new
confirmation. Product cleanup followed by an identity failure is non-atomic; access must stay revoked
and Rust cleanup must be idempotent. This lane verifies that boundary with an injected cleanup mock,
not the Rust transaction. Mail exceptions swallowed by Better Auth are surfaced by a request-local hook.

Account callbacks use `/#/auth`; OAuth failures use `/#/auth/error`. Reset/deletion mail links carry
transient credentials in the fragment, which is not sent in HTTP requests. The browser synchronously
consumes query/hash callbacks and replaces the address before creating API resources or rendering
forms. It never persists tokens. Deletion requires an explicit confirmation POST; reset uses the
library's native token-consuming POST. Legacy native reset redirects remain accepted.

`ConversationPage` contains only owner-scoped IDs, institution IDs and creation times. History reads the
persistent list endpoint and uses normal cursors. `VersionCreate.language` defaults to `en` when omitted;
new upload/fetch controls explicitly submit `en|vi`. Saved-URL fetch returns a Job, never an approval.
Graph create/action and optional discovery schemas/paths follow the addendum. Admin controls create
entities and evidence-backed candidates, and approve/reject listed edges through those exact routes.
An empty listing is explicitly empty; missing backend integration renders unavailable. Discovery results remain
unreviewed; graph ID cursors are the documented institution/role-bound exception to timestamp cursors.

See [operator commands](operator.md) for the guarded setup, immutable price import and retention paths.

## Web evidence, confidence and personal spaces (contract freeze 2026-11-18)

Evidence always carries `origin` (`approved` or `web`), `domain` (web host, else null), `retrieved_at` (fetch
time of the cited web capture, else null) and `confidence` (Jev Confidence, or null when Jev is not configured).
`Claim.confidence` is the lowest cited-evidence overall confidence, times the Jev claim-support probability
when `EVIDENCE_PROVIDER=jev`; null when any cited evidence lacks confidence. `Answer.confidence` is the lowest
claim confidence (null for abstentions or unknown). Answers citing web evidence are `qualified`. Search
results (`POST /search`) are approved-only and carry `origin: "approved"` with null domain/fetch time/confidence.
Graph edges include `confidence` (Jev relation score, null for admin-created or unscored edges).

`GET /institutions/{id}/web-documents` (admin): the institution's cached web pages, `(created_at,id)` cursor,
blocked pages excluded. `state` is `fresh` until exactly 168 hours (absolute time, independent of time zone
and DST) after `fetched_at`, then `stale` (also when an admin forced a refresh); `failed` when the last
re-fetch failed. `source_id` is the promoted source (null until promoted); `confidence` is the best stored
score among the current capture's chunks. `PATCH .../{id}` with `promote` creates a url source and a
`pending_review` version through ordinary ingestion. It is idempotent once that version exists (a second
promote returns the same source); if ingestion failed and the promoted source has no version, the next
promote completes ingestion into the same source. `refresh` marks the page stale so its next use re-fetches
it (no paid call in the request). `block` excludes the page from retrieval, discovery, scoring and listing,
including every URL variant and redirect: pages are compared by a normalized URL key (http and https equal,
lowercase host, no default port, fragment, trailing slash or `utm_*`/`fbclid`/`gclid` parameters) of both the
requested and the final URL. Blocking also blocks cached pages sharing either key; a fetch whose final URL
matches a blocked key is discarded before it is stored. Cross-institution IDs are 404; students 403.

Promotion in a school institution creates an `origin: approved`, `visibility: institution` source. In a
personal space nobody approves for an institution: the promoted source is private to its owner
(`visibility: admin`) and its version label starts with `Saved by you`. Wire `origin` stays `approved` for
saved pages after the owner approves them (the ingestion and review flow only operates on that origin), so
clients must label `origin: approved` evidence in a `kind: personal` institution as "Saved by you", never as
an approved or official document.

`PUT /institutions/{id}/domains` (admin) replaces the trusted domain list (1..20, IDNA/lowercase normalized,
deduplicated, hostnames only; IP literals and paths are 400). A host matches when equal or a dot-separated
subdomain. `POST /me/personal-space` (session, CSRF) returns 201 with the caller's single personal institution
(`kind: personal`, coverage `web_discovery`, or `approved_sources` once a saved page is approved), creating
it with the caller as admin if absent; repeated calls return the same existing space (also 201). Personal
spaces are never listed by `GET /institutions` (public, schools only); the owner finds theirs through `GET /me`
memberships or `POST /me/personal-space`. Other users receive 404 on every scoped route. Deleted identities
cannot create one, and account deletion pseudonymizes the stored owner. `GET /institutions/{id}/budget` and
the feedback administration routes (`GET .../feedback`, `PATCH .../feedback/{id}`, `GET
.../feedback/{id}/context`) are school views: in a personal space they return 403 `forbidden` (the budget is
the application-wide monthly ceiling, which a space owner must not see). Students submit feedback as before.

Capabilities: `discovery` is `disabled/paid_calls_disabled` outside live mode, `disabled/not_configured`
without TinyFish or Jev keys, mirrors `answers` when answers are unavailable (including missing Jev prices
or budget), `unavailable/quota_exhausted` after a TinyFish 402 (until 00:00 UTC) or when a global daily
self-limit is reached (a single institution's exhausted share ends only that institution's discovery, as an
abstention with an explanation), `unavailable/provider_failed` during a 30 s cooldown after another TinyFish failure, else available.
Discovery quota, rate limits or timeouts during an ask produce an abstention with an explanation, not an error.
Live TinyFish behaviour, allowance accounting and Jev calibration are unverified (loopback mocks only).

## Self-serve SaaS (frozen 24 November 2026)

Owner decisions: invitations show their address prefilled and locked; verified university addresses can
join their institution as students (`REGISTRATION_MODE=institution_domains`); universities request a
space and a platform operator approves it; admins manage everything in the app. Schemas are in
`packages/contracts/src/index.ts`; data is in `migrations/0008_saas.sql`.

| Method and path | Who | Body → response |
| --- | --- | --- |
| `POST /api/v1/invitations/preview` | anyone holding the token (rate limited) | `InvitationPreviewRequest` → `InvitationPreview`; 404 for unknown, expired, revoked or redeemed |
| `POST /api/v1/institution-requests` | public (rate limited per visitor IP and per contact) | `InstitutionRequestCreate` → `InstitutionRequestReceived` (201) |
| `GET /api/v1/institutions/{id}/members` | institution admin | `MemberPage` (emails/names via auth `UserLookup`) |
| `PATCH /api/v1/institutions/{id}/members/{user_id}` | institution admin | `MemberUpdate` → `Member`; never demotes or revokes the last active admin or yourself |
| `GET/POST /api/v1/institutions/{id}/invitations` | institution admin | `InvitationPage` / `InvitationCreate` → `InvitationCreated` (mailed through auth when email is available) |
| `POST /api/v1/institutions/{id}/invitations/{invitation_id}/revoke` | institution admin | → `InvitationSummary` |
| `POST /api/v1/institutions/{id}/invitations/{invitation_id}/resend` | institution admin | → `InvitationResent` (rotates the token; the old link stops working) |
| `GET/POST /api/v1/institutions/{id}/email-domains` | institution admin | `EmailDomainPage` / `EmailDomainCreate` → `EmailDomain`; 409 if another institution owns it |
| `DELETE /api/v1/institutions/{id}/email-domains/{domain}` | institution admin | 204 |
| `GET /api/v1/operator/institution-requests?status=` | platform operator | `InstitutionRequestPage` |
| `POST /api/v1/operator/institution-requests/{id}/decision` | platform operator | `InstitutionRequestDecision` → `InstitutionRequest`; approve creates institution + email domain + admin invitation mailed to the contact |
| `GET /api/v1/me` | signed in | `Me` now includes `operator` |

Internal, loopback only, `Authorization: Bearer INTERNAL_AUTH_SECRET`:

| Direction | Path | Body → response |
| --- | --- | --- |
| auth → api | `POST /internal/domains/check` | `DomainCheck` → `DomainMatch`, 403 when no institution owns the domain |
| auth → api | `POST /internal/memberships/domain-join` | `DomainJoin` → `Membership` (student only; revoked or deleted identities never rejoin) |
| api → auth | `POST /internal/mail/invitation` | `InvitationMail` → 202 / 503 when mail is not configured |
| api → auth | `POST /internal/users/lookup` | `UserLookup` → `UserLookupResult` |

Services reach each other through `API_INTERNAL_URL` and `AUTH_INTERNAL_URL` (fixed to 3810/3811 except
under `NODE_ENV=test`). With `TRUSTED_PROXY=cloudflare`, rate limits key on `CF-Connecting-IP` only when the
TCP peer is loopback.

### Amendments after independent review (24 November 2026, before any implementation)

1. **Schools only.** Members, invitations and email-domain endpoints exist only for `kind='school'` institutions (SQL-enforced); personal spaces answer 404 and can never invite or claim domains.
2. **Domain ownership.** A domain admits self sign-up only when `verified_at` is set: by an operator (`POST /api/v1/operator/email-domains/{domain}/verify`, `GET /api/v1/operator/email-domains?verified=false`) or by approving a request whose contact address is at that domain (the emailed admin invitation proves mailbox control). Public webmail domains are always refused. `EmailDomain.verified` reports it.
3. **Requests** must come from an address at the claimed domain (DB check); one pending request per domain and per contact; decisions record `decided_by` and an optional `reason`; approval claims the row first (`UPDATE … WHERE status='pending' RETURNING`).
4. **Invitations:** check, redeem and preview require `revoked_at IS NULL`; revoke and redeem are mutually exclusive (DB check). Approval-issued invitations set `issued_by_operator=true` and are authorised through `platform_operators`; no phantom `operator:` memberships, and such ids never count as admins. Resend returns the new `link`. `email` is erased on redeem, revoke and account deletion. Preview reports `account_exists`.
5. **Last-admin guard** locks the institution row (`FOR UPDATE`) before counting active admins.
6. **Public eligibility:** `POST /api/v1/registration/eligibility` (`EligibilityRequest` → `Eligibility`), rate limited, answers only for verified school domains; sign-up refusals stay generic.
7. **Audit:** role changes, removals, invitations, domain claims and verification, request decisions and operator grants append to `product.audit_events`; memberships record `via` and `created_at`.
8. **Proxy IP:** `TRUSTED_PROXY=cloudflare` requires `EDGE_SECRET`; services trust `CF-Connecting-IP` only with `X-Noti-Edge: EDGE_SECRET`, added by the edge solely on its cloudflared-only listener, and strip that header otherwise.
9. **Test isolation:** `NODE_ENV=test` refuses a non-loopback `APP_ORIGIN` and any database not named `noti_school_test_*`.
10. **Deploy order:** Rust must accept `registration` and `operator`/`email` additions in the same release as auth and web; identity never fails closed on an added field.
11. **Edge:** the Worker refuses `/internal` (404); the HomeLab edge also refuses `/internal`.
