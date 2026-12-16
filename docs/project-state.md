# Project state, tasks and pending work

Last updated: 2026-12-15. Owner: Danny. Status: **not ready for open public use** (Fable 5.2 review, verified).
Update this file when a task finishes or a decision changes.

## 1. Current state

| Item | State |
|---|---|
| Public site | `noti.school` has been public since 2026-11-24 (Cloudflare Worker + `noti-school-tunnel`), by owner decision. |
| Deployed release | 2026-12-16: `polish-web` 08ff855 (owner approved). Web on the Worker (version `888522d7`, bundle `index-cn85Pkum.js`); HomeLab `releases/3a32c0b` (API and identity from 3a32c0b, no dependency or migration change). Gates on the HomeLab: foundation 20/20, auth 56/56, web unit 43/43, clippy, Rust lib and security, all DB tests 79/79 (incl. review-queue), Playwright 195/198 then the 3 failures fixed or passing alone (phone console test 6/6 after the visible-only fix). Rollback: `ln -sfn releases/7a7ef7b current`, restart `noti-school-api` and `noti-school-auth`; Worker rollback to `8effca9b`. Earlier: 2026-12-13: web `b929397` on the Worker (version `8effca9b`, bundle `index-ErTRDIo2.js`; user-journey fixes). 2026-12-12: web `b83ca39` (Impeccable fixes). 2026-12-11: HomeLab `releases/7a7ef7b` = API binary from `486cb0b` (API source unchanged) + identity on better-auth 1.7.7, passkey 1.7.7, zod 4.6.7, nodemailer 10.1.4. Rollback: `ln -sfn releases/486cb0b current`, restart `noti-school-auth`. |
| Branches on GitHub | `main` (`825d684`), `polish-web` (43 commits ahead of `main`, not merged), `api-fix`, `saas-integration`, `jev-web`, `auth-password-only`, `clay/port`. All pushed 2026-12-05. |
| Registration | `invite_only`. Asking needs a signed-in member. |
| AI providers | OpenAI: embeddings, ranking, writing answers, evidence sufficiency. Jev: passage classification and web passage confidence. TinyFish: web search. Live `EVIDENCE_PROVIDER=openai` and `CLAIM_CHECK=off` since 2026-12-16 (owner decision after the end-to-end claim-check benchmark and council; data in the final-report `benchmark/end-to-end` folder). Change only with the owner's yes. |
| AI budget | USD 50/month combined cap. USD 0.35 of November reservations are still unresolved. |
| Style | Clay look and landing page. The Registrar redesign was reverted (`d7b3f9f`). Ask before changing style. |

## 2. Test status

| Suite | Result | Note |
|---|---|---|
| Web unit tests | 43 / 43 pass (2026-12-09) | Includes the CSP hash test. |
| Web (Playwright, mocked services) | 198 / 198 pass (2026-12-09) | Run against the built `dist`; build first. Run in two parts (over 10 min total). |
| Web after Privacy/Terms change | 105 / 105 (marketing, saas, confidence) | |
| Auth service | 56 / 56 pass (2026-12-09) |
| Integration (TypeScript + PostgreSQL) | 9 / 9 pass (HomeLab disposable cluster, 2026-12-09) | Two stale tests fixed: old `Invitations`/`Accounts` constructor calls, and a hard-coded port 3811. Script: `.integ.sh` in the build checkout. |
| Root check, worker, infra | 20/20, 2/2, infra check pass (2026-12-09) | `infra:check` needs `cloudflared`; run it on the HomeLab. | |
| Rust API | 79 / 79 pass (HomeLab, 2026-12-09, `d809ec0`) | Includes all database tests on a disposable cluster. On the Mac the PDF sandbox test still fails (`prlimit` is Linux-only). |
| Not tested | | Real email delivery, Google sign-in, signed-in use of the public site, live answer quality. |

## 2a. Live site check, 2026-12-05 (`https://noti.school`, signed out, no credentials used)

| Check | Result |
|---|---|
| 12 marketing pages + auth, sources, history; desktop 1440 px and phone 390 px | All load (200), one `h1` each, no horizontal overflow, no script errors. Only 401s are the expected signed-out `/api/v1/me` and sources reads. |
| `/healthz`, `/readyz` | 200; `readyz` says `"status":"degraded"`. |
| `/api/v1/capabilities` | 200, `mode: live`, answers/indexing/discovery/email/password available, `registration: invite_only`. |
| **Sign-in page** | **Broken.** No sign-in form; it shows "Sign-in availability is not confirmed." Home shows "Answer availability could not be checked." Likely cause: the Worker serves a web build uploaded 2026-11-23 that does not know the newer API's `registration` field, so its strict contract rejects the capabilities reply. |
| **Sign-in POST from `https://noti.school`** | **403 `forbidden`** at the API CSRF check (`apps/api/src/auth.rs` `csrf`): live `api.env` and `auth.env` both have `APP_ORIGIN=http://localhost:3000` and `NODE_ENV=development`. Every signed-in write (sign-in, ask) is refused from the public origin. |
| Privacy page | Still the old draft text; `38767a5` is not deployed. |
| Language switch | Not in the live build (added in `800f092`, not deployed). |
| Security headers | `x-frame-options`, `nosniff`, `referrer-policy` present. **No HSTS, no CSP.** |
| `www.noti.school` | Does not resolve. |
| Signed-in flows, answers | **Not testable** until the two sign-in faults above are fixed. |
| Backups | Only the 2026-11-24 pre-migration dumps; no schedule. |

Conclusion: a visitor today cannot sign in on `noti.school`. The site works only as a brochure.

## 3. Done (this cycle, on `polish-web`)

- `6d56cb0` History and answers show the owner's own question after reload.
- `800f092` Vietnamese marketing pages, product example and help; header language switch.
- `a57ae9a` Signed-in home lists recent questions.
- `9968354` Abstained answers list the approved documents that were searched.
- `6d10619` Admin web pages grouped by school domain and confidence.
- `b97beff` Site language changes only on a hand choice.
- `79f166f`, `a4dcc59`, `cb7a2cb` Failing web tests fixed.
- `42aba56` Invitations without a stored address offer only Revoke.
- `6ee3519` Collection tab lists each document with kind, date and use in answers.
- `38767a5` Privacy and Terms in Vietnamese; Privacy names OpenAI, Jev and TinyFish correctly.

## 3b. Outside review and council, 2026-12-15

An outside product review (7.1/10) was triaged with the code. Batch 1 (UI) and the council's smaller versions of
four design items are on `polish-web` and **deployed 2026-12-16**.

**Batch 1 (web):** students see "Source support: Strong / Partial / Weak", not "High 86%" (score is not
calibrated; admin views keep numbers); first question shown once; reset buttons "Send reset link" /
"Update password"; a school with no documents shows an empty state instead of a question box; "Not enough
evidence" has a plain heading, collapsed document list and no empty sources panel; a sample question that
replaces a typed draft offers Undo.

**Council** (run `wf_2e1f1af2-771`, 10 voices, 3 rounds, 4 judges; verdict: amended Option A, "configure, do
not build"):

| Item | Verdict | Done on `polish-web` | Still open |
|---|---|---|---|
| 1 Student access request | No request form, no migration. Open `institution_domains` only after 6 gates | Neutral invitation copy (`authStudentInvite`, `faqJoinInvite`); approving a school request stores its domain **unverified** while `institution_domains` is on (`requests.rs`); verification and invitation mail have separate daily buckets (`mail.ts`) | HCMIU written yes and its verified student domain (owner sends the email); Turnstile via Better Auth `captcha` plugin on `/sign-up/email` only (needs a Turnstile site key: owner); consent checkbox + stored record naming the controller (owner's legal identity); drain alert at 20-50% of the verification bucket |
| 2 Academic context | Defer the schema | Fixed line under an answer whose cited passage names an intake or cohort (`K2025`, `khóa 2021`, `trở về trước`, `intake`, `cohort`) | Trigger to revisit: an approved source has more than one version, or a live title names a cohort. The council's mocked eval cases were **not** added: the harness scripts provider replies, so a "failing" case would prove nothing |
| 3 Console layout | Build now, UI plus one read-only endpoint | Tabs: Documents (with "Needs review" across all documents), Members, Invitations, Email domains, Usage and feedback. `GET /institutions/{id}/review-queue` (admin; 404 other school, 403 student) | API test added to the ignored DB suite, **not run** (dedicated DB on port 54390 was down). 180-day feedback-comment purge not built |
| 4 Interface vs answer language | Build now, precedence fix | Interface language only from the header switch or browser; the composer picker sets only the answer language; labels follow the interface, answer text keeps `lang` of the answer (WCAG 3.1.2) | Live check after deploy |

Council dissent: judges called the Free-plan WAF rate rule useless against a slow mail drain, so Turnstile is a
hard gate. Unverified: whether the live edge sends a CSP header (Turnstile needs `script-src` and `frame-src`
`https://challenges.cloudflare.com` only if it does); Law 91/2025 article citations come from a commercial
translation.

## 4. Pending tasks

### Blockers before open public use

Done 2026-12-09 (owner approved: "upload the web build ... do the sign-in and everything"):

- [x] **Web on the Worker.** `polish-web` web build uploaded with `wrangler deploy` (Worker version `ee4564d3`, bundle `index-DauZgj9T.js`). Sign-in form, language switch and new Privacy/Terms are live. No API/auth code changed since `6d56cb0`, so the HomeLab release stays `6d56cb0`.
- [x] **Public sign-in config.** `api.env` and `auth.env`: `NODE_ENV=production`, `APP_ORIGIN=https://noti.school`. Backups: `*.bak-20261209-193613-pre-public`. Public sign-in probe now 400 (accepted) instead of 403.
- [x] **PM2 saved list.** `pm2 save` now holds the 4 other apps plus the 4 noti processes. Old dump: `~/.pm2/dump.pm2.bak-20261209`.
- [x] **Backups.** `shared/db-backup.sh` (product + noti_meta schemas, auth schema; 14 days) runs daily at 03:20 (cron). First run checked by converting each dump back to SQL: 26 sources, 130 chunks, 49 answers, 3 users. A full restore into a scratch database is **not done yet**.
- [x] **Rate limits.** `edge.mjs` now has two loopback listeners: 3840 (SSH/local, no proof) and 3841 (cloudflared only, adds `X-Noti-Edge`). Tunnel ingress points at 3841. `TRUSTED_PROXY=cloudflare` + `EDGE_SECRET` (from `shared/edge.env`) in both env files. Edge log confirms `cf-connecting-ip` arrives. Backups: `edge.mjs.bak-20261209`, `~/.cloudflared/noti-school.yml.bak-20261209`.
- Note: `/readyz` returning 200 with `"status":"degraded"` is the designed ready reply (`apps/api/src/lib.rs` `ready`), not a fault.
- Note: Danny's `ssh -L 3000:127.0.0.1:3840` loopback access no longer signs in (origin is now `https://noti.school`). Use the public site.

Done 2026-12-09, second pass ("fix everything"):

- [x] **HSTS and CSP** in `apps/web/public/_headers` (Worker `aef9deda`). CSP allows only the splash script, by sha256; `apps/web/tests/headers.test.ts` fails if `index.html` changes without the hash. Checked live: no CSP violations, sign-in form loads.
- [x] **`www.noti.school`**: Worker `noti-school-www` (custom domain) answers 301 to `https://noti.school` with path and query.
- [x] **Uptime check**: `shared/uptime.sh`, cron every 5 min, checks public `/readyz`; logs each UP/DOWN change and every DOWN check with PM2 state to `shared/logs/uptime.log`. It does not alert anyone yet (no alert channel chosen).
- [x] **Restore test**: the 2026-12-09 dumps restore into a scratch database with no errors; 26 sources, 130 chunks, 49 answers, 3 users, equal to live.
- [x] **Rust DB tests**: disposable cluster on 127.0.0.1:54390 (`.dbtest.sh` in the build checkout; created and deleted per run). Commit `6e4a94a`, every test including ignored DB tests: lib 47/47, rag 6/6, saas 9/9, security 17/17 = **79/79 pass**; fmt and clippy (`-D warnings`) clean.
- [x] **Test fixes**: fake identity/API services in the tests now bind free ports instead of 3811/3810. Before this, one test reached the **live** identity service with a synthetic cookie (refused, no harm). The web evidence test expects the `question` field from `6d56cb0`; the institution-request paging test makes its own second request.
- [x] **R4-02, R5-02, R6-01, R6-02**: already fixed in code; recorded in `docs/verification-status.md`.

Still open:

1. **Signed-in test on the live site.** Test account `qa-live-20261209@noti.test` (student, HCMIU) invited by operator bootstrap; invitation file `shared/qa/invite-live-20261209.json` (expires 2026-12-11). Owner types the password; then drive ask, answer, sources, history, and the 4 test questions.
2. **Merge.** Merge `polish-web` into `main` (hard gate).
3. **Calendar answers.** Re-extraction cannot fix this: the PDF never states a semester start date as text; it is only implied by grid position (class week 1 under the calendar-week column whose Monday is 7 Sep 2026). `pdftotext -layout` keeps columns only roughly aligned. An admin must approve an HCMIU text source that states the dates (for example an OUAA notice). Dates must not be typed in by hand.
4. **USD 0.35 November holds.** 4 reservations in state `uncertain` (USD 0.347). `product.reconcile_ai` writes an immutable record and needs the actual charge. Owner decision: enter amounts from the OpenAI/Jev usage pages, or record them at the full hold (over-counts, never under-counts).
5. **Old `@noti.test` account and 64 sessions.** Permanent deletion; needs the owner's yes.
6. **Uptime alerts.** Choose a channel (for example the homelab Discord bot) before the check sends messages.
7. **Turnstile** on public forms (institution request, sign-in). Not started; registration is invite-only and per-visitor rate limits are live.
8. **Labelled EN/VI evaluation set.** Not started; needs questions with answers taken from approved HCMIU documents.
9. **Cloudflare Web Analytics script (found 2026-12-09).** Cloudflare injects `static.cloudflareinsights.com/beacon.min.js` into live pages; the CSP blocks it and every page logs a console error. Owner choice: turn the injection off in Cloudflare (recommended, no tracking in user-facing pages) or allow it in the CSP.
10. **School console mixed language.** Fixed 2026-12-10 for the Collection tab's cards, form, budget and feedback labels. Still English: the version review panel, report context details and graph form.

11. **Audit trail gaps (found 2026-12-09).** `product.audit_events` (API role: SELECT and INSERT only) covers members, invitations, email domains, institution requests and operator grants. Not recorded: who set feedback to reviewed/resolved and when; sign-ins and failed sign-ins (Better Auth session rows vanish at sign-out); account deletion. No screen or API reads the trail. Design change: take it to a council before building.
12. **Dependency fixes: deployed 2026-12-11.** Read-only `getMigrations` check on the live auth schema: nothing to create or add. Follow-up: the root `package.json` dev tools still pin `zod` 4.6.5 and `better-auth` 1.7.6 (used by `scripts/auth-migrate.ts`); bump them before the next identity migration. 2026-12-09 audit: 16 advisories (2 critical, 6 high) in `better-auth` 1.7.6, `seroval` via `solid-js` 1.9.15, `zod` 4.6.5, `nodemailer` 10.0.10. Bumped to 1.7.7, 1.9.20, 4.6.7, 10.1.4 on `polish-web`; `pnpm audit --prod` is clean. The critical `better-auth` items need the OAuth state, magic-link or OAuth-proxy paths; live has Google disabled and no magic link, so exposure is low, but the identity service must be redeployed before Google sign-in is turned on.

Security check 2026-12-09: no secrets in the built or live bundle, no source maps served (the `.map` path returns the HTML fallback), no `import.meta.env` values, gitleaks over the full history finds only test passwords; the live API sends no CORS headers, refuses a foreign-origin sign-in POST with 403, and sets the admission cookie `HttpOnly; Secure; SameSite=Lax`.

Screens: `.verification/noti-school-screens-2026-12-10.pdf` (41 English screens, local only, not in Git). Design review 2026-12-10: 22 items in `.verification/noti-school-design-review-2026-12-10.pdf`, all fixed in `a10e787` (browser suite 198/198); after-screens in `.verification/noti-school-screens-after-review-2026-12-10.pdf`. Deployed 2026-12-11 (`7a7ef7b`). User journey 2026-12-12: `.verification/noti-school-user-journey-2026-12-12.pdf` (64 screens, blockers ranked). Fixes for 14 of its findings on `polish-web`, before/after plus 5 Blueprint diagrams (blockers, visitor, student, admin, system) in `.verification/noti-school-journey-fixes-2026-12-13.pdf`; deployed 2026-12-13. Diagram sources on the portal Blueprint Lab: `noti-blockers-before-after`, `noti-visitor-journey`, `noti-student-journey`, `noti-admin-journey`, `noti-system-deployment`, plus `noti-answer-pipeline`, `noti-trust-boundaries` and the schema maps `noti-db-content`, `noti-db-access`, `noti-db-ledger` (all 30 product tables are in migrations 0001-0008; the auth schema is Better Auth core plus passkey). Open: office contact for "Not enough evidence" (needs a verified HCMIU contact), answer labels follow the answer language (design decision), console still one long tab. UI gaps: `docs/design/ui-gaps-2026-12-09.html`.

Finding 2026-12-09: the HCMIU web cache holds pages from other schools (`uhi.ac.uk`, `www.lboro.ac.uk`, `mech.hku.hk`, `www.maastrichtuniversity.nl`) and `www.facebook.com`, from open search on 2026-12-01. The `school` score rejects them as designed (Maastricht 0.05), and no answer cites a web page (all 44 citations are uploaded documents). No code change.

### Jev conflict check: fixed 2026-12-09 (`486cb0b`, live)

- Cause: `pipeline.rs` refused when Jev's "conflict" probability was > 0.1 and dropped passages below 0.9. Measured on the approved PDFs (`~/noti-diag/jev_probe.py` on the HomeLab, 4 questions): non-conflicting passages score 0.06-0.39 on conflict; correct passages 0.5-0.96 on relevance.
- Fix: `providers::JEV_CONFLICT_AT = 0.5` (evidence and claim checks), `JEV_EVIDENCE_AT = 0.5` (passage keep + sufficiency); `JEV_CLAIM_AT = 0.9` per claim is unchanged. Test `jev_claim_thresholds_are_probabilities`.
- HomeLab gates on `486cb0b`: fmt, clippy, lib 42/42, security 16/16 (1 skipped: port 3811 held by live auth), release build. Release `releases/486cb0b` = `6d56cb0` + new API binary; rollback `ln -sfn releases/6d56cb0 current` and restart.

### Should fix soon

- Tunnel DNS refresh timeouts.
- R4-01, R5-01, R5-03 in `docs/verification-status.md` not re-checked.

### Optional (owner's choice)

- "Stop waiting" sits below the fold on a 720 px-tall screen.

## 5. Working rules

- Commit as Lê Thành Danh, no AI attribution.
- Hard gates: push, merge to `main`, deploy, production change, `pm2 save`, provider config.
- Never print DSNs, secrets or tokens. The owner enters passwords.
- Never invent HCMIU facts.
- UI work is done by the coordinator session in small slices, not by subagents.
