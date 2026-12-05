# Project state, tasks and pending work

Last updated: 2026-12-05. Owner: Danny. Status: **not ready for open public use** (Fable 5.2 review, verified).
Update this file when a task finishes or a decision changes.

## 1. Current state

| Item | State |
|---|---|
| Public site | `noti.school` has been public since 2026-11-24 (Cloudflare Worker + `noti-school-tunnel`), by owner decision. |
| Deployed release | `6d56cb0` on the HomeLab. Later web work on `polish-web` is **not deployed**. |
| Branches on GitHub | `main` (`825d684`), `polish-web` (43 commits ahead of `main`, not merged), `api-fix`, `saas-integration`, `jev-web`, `auth-password-only`, `clay/port`. All pushed 2026-12-05. |
| Registration | `invite_only`. Asking needs a signed-in member. |
| AI providers | OpenAI: embeddings, ranking, writing answers. Jev: passage classification, evidence sufficiency/conflict and claim support. TinyFish: web search. Live `EVIDENCE_PROVIDER=jev` (restored 2026-12-02). Change only with the owner's yes. |
| AI budget | USD 50/month combined cap. USD 0.35 of November reservations are still unresolved. |
| Style | Clay look and landing page. The Registrar redesign was reverted (`d7b3f9f`). Ask before changing style. |

## 2. Test status

| Suite | Result | Note |
|---|---|---|
| Web (Playwright, mocked services) | 198 / 198 pass | Run against the built `dist`; build first. Run in two parts (over 10 min total). |
| Web after Privacy/Terms change | 105 / 105 (marketing, saas, confidence) | |
| Auth service | 56 / 56 pass | |
| Rust API | 62 pass, 2 fail, 14 not run | Failures are Mac-only (`/usr/bin/prlimit` missing; port 3811 held by SSH forward). Database tests have not run anywhere. **Not a pass.** |
| Not tested | | Real email delivery, Google sign-in, sign-in on the public site, backup restore, live answer quality. |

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

## 4. Pending tasks

### Blockers before open public use (need owner approval: live server changes)

0. **Stale web on the Worker.** Web assets were last uploaded 2026-11-23 and do not accept the current API reply, so no sign-in form appears. Needs a web build + `wrangler deploy` (hard gate).
1. **Public sign-in.** Live `api.env` and `auth.env` has `NODE_ENV=development` and `APP_ORIGIN=http://localhost:3000`. Requests from `https://noti.school` get 403; cookies are not `Secure`.
2. **PM2 saved list.** The dump dates from 2026-11-02 and has no noti processes. A reboot takes the site down. Needs `pm2 save` (hard gate).
3. **Backups.** No scheduled database backup and no restore test.
4. **Rate limits.** No `TRUSTED_PROXY` / `EDGE_SECRET`; `edge.mjs` does not add `X-Noti-Edge`. All visitors share one rate-limit bucket.
5. **Deploy.** Merge `polish-web` and deploy the reviewed build (hard gate).
6. **Rust tests.** Run the database tests on the HomeLab and get a green run.

Open decision: take the site offline until 1 to 4 are fixed, or leave it up and fix it live.

### Approved work (no further approval needed)

- **Jev conflict check.** Jev rejects good HCMIU passages as "sources may conflict". Find the cause in `apps/api/src/pipeline.rs` / `confidence.rs` and fix it in code. Test on the 2 approved PDFs (877/QĐ-ĐHQT, Academic Calendar 2026-2027) within the USD 50 cap. Until then most live questions are refused.

### Should fix soon

- Uptime check (`/readyz` returns 200 with "degraded").
- Turnstile bot check on public forms.
- HSTS and CSP headers.
- Resolve the USD 0.35 November reservations.
- Remove the leftover `@noti.test` account and its 64 sessions.
- Labelled EN/VI evaluation set.
- Tunnel DNS refresh timeouts; `www.noti.school` does not resolve.
- Unverified items R4-02, R5-02, R6-01, R6-02 in `docs/verification-status.md`.

### Optional (owner's choice)

- "Stop waiting" sits below the fold on a 720 px-tall screen.

## 5. Working rules

- Commit as Lê Thành Danh, no AI attribution.
- Hard gates: push, merge to `main`, deploy, production change, `pm2 save`, provider config.
- Never print DSNs, secrets or tokens. The owner enters passwords.
- Never invent HCMIU facts.
- UI work is done by the coordinator session in small slices, not by subagents.
