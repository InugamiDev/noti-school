# Implementation design contract

`DESIGN.md` describes the Registrar system the client is built in. The reference board at `docs/design/references-2026-12.html` is the source for its direction, per-screen information architecture and the go-to-market checklist.

Journey: a student recognises the institution being searched, writes in English or Vietnamese, submits without an animation gate, receives final validated claims or a stated limitation, opens the source version and page beside the answer, follows up, or reports. Auth forms keep question drafts in tab session storage. Admin authority derives from the Me membership; unauthorised visitors see sign-in guidance, not fabricated controls or data.

Anti-generic gate: no gradients, glass, pills, KPI cards, 3D scenes or mock policies. One composer is the primary tool. Repeated screens use ruled rows, tables and forms.

State matrix: initial loading, unavailable institution, empty collection, unauthenticated or forbidden, source expiry or archive, malformed response, network error, generation pending or cancelled, supported, qualified or abstained answer, feedback success or failure, upload pending or failure, and missing mail or OAuth. Schema validity is not evidence verification; nothing is labelled verified.

QA: desktop 1440x900 and phone 390x844 at minimum; real keyboard paths for the composer, citations, the reader and admin tables; long Vietnamese strings at 390px; source and auth failure. Backend success in tests uses explicitly synthetic intercepted fixtures. No model or provider calls in tests.
