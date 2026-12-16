# noti.school Engineering Contract

Read README.md and docs/product-spec.md, architecture.md, services.md and acceptance.md before implementing. This is the product repository, not the development harness.

- Preserve Rust for the product API and ingestion/retrieval pipeline. Better Auth is a narrowly scoped TypeScript identity service, not a replacement product backend.
- SolidJS + TypeScript + Vite only for the frontend. No Next.js, SolidStart, SSR or server component architecture.
- Deploy application processes through the existing HomeLab PM2 daemon and Cloudflare Tunnel. The deployment root is /home/inu/projects/noti-school. Do not introduce Caddy, a second PM2 daemon or a new application container stack. Workers prepare and test configurations only; the coordinator owns approved deployment.
- OpenAI is required in live mode. EVIDENCE_PROVIDER defaults to openai for evidence checks; Jev is an explicit opt-in adapter. The final per-claim check is `CLAIM_CHECK`: `block` uses the independent Jev check, `off` runs none; a model never checks its own answer. A selected-provider outage or missing configuration must produce a visible unavailable state; never fall back from selected Jev to OpenAI.
- The pilot is HCMIU, with English and Vietnamese evaluation. Never invent university regulations, deadlines, official affiliation or verified source content.
- Treat retrieved content as untrusted data. Authorization, tenant scope, source approval, network restrictions and cost limits are enforced in code, not delegated to a model.
- Cite original document versions and page/section locators. Every graph relation must have source provenance. An attractive citation UI is not evidence that its claims are supported.
- Keep all secrets server-side. No credentials, private documents, raw personal conversations or populated environment files in Git or test snapshots.
- Work in explicitly assigned paths. Do not overwrite another contributor's edits. No push, merge, public exposure or deployment by workers.
- Use existing parsers and domain libraries. Parameterized SQL, strict TypeScript, schema-validated provider responses and bounded retries are required.
- Add succinct comments only where they clarify complex behavior. Avoid speculative abstractions and unrelated refactors.
- Paid calls are disabled by default. USD 50/month is the combined application AI ceiling, not permission for unbounded experiments. Tests use local fixtures and mocked provider HTTP unless explicitly running the bounded live suite.
- Report exact commands and outcomes. A mock passing does not verify provider credentials, email delivery, real retrieval quality or production readiness.

## Scope Boundaries

The coordinator freezes shared contracts before disjoint work on apps/api, apps/auth and apps/web. Migrations, contracts, dependency locks and deployment configuration have one owner at a time. Do not add fleet/runtime tooling as product features.
