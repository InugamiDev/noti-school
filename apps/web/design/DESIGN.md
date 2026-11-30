---
name: noti.school Registrar
colors:
  primary: '#a8431f'
  on-primary: '#ffffff'
  background: '#faf7f2'
  surface: '#ffffff'
  text: '#1c1b19'
  muted: '#6b665e'
  rule: '#e4ded3'
  evidence: '#1f6f5c'
  caution: '#8a5a00'
  error: '#b42318'
typography:
  body:
    fontFamily: 'Be Vietnam Pro, Segoe UI, system-ui, sans-serif'
    fontSize: '16px'
    fontWeight: 400
    lineHeight: 1.6
  heading:
    fontFamily: 'Source Serif 4, Georgia, serif'
    fontSize: '36px'
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: '-0.01em'
  locator:
    fontFamily: 'JetBrains Mono, ui-monospace, monospace'
    fontSize: '12px'
    fontWeight: 500
rounded:
  chip: '4px'
  control: '6px'
  card: '8px'
spacing:
  sm: '8px'
  md: '16px'
  lg: '24px'
components:
  primary-button:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.on-primary}'
    rounded: '{rounded.control}'
    padding: '{spacing.md}'
---

## Overview

Registrar (owner-approved direction A, `docs/design/references-2026-12.html`). The product looks like the thing it cites: a well set official document with a living index. Warm paper, ink, hairline rules, a serif for headlines and answer text, a humanist Vietnamese sans for interface, mono for page and section locators. One light theme. It replaces the Clay system: no pills, no glass, no gradients, no 3D hero.

## Colors

Tokens live in `src/style.css`. Paper `#faf7f2` is the page, surface `#ffffff` is anything you write in or read closely (composer, reader, cards, table bodies), ink `#1c1b19` is text, muted `#6b665e` is secondary text, rule `#e4ded3` draws every division. Clay `#a8431f` is the single brand accent: primary actions, links, the current-page mark. Evidence green `#1f6f5c` is reserved for evidence (citation chips, cited passages, approved-source marks) and is never decoration. Caution `#8a5a00` and error `#b42318` are states and always come with words. Field borders use `#8c857a` so inputs keep 3:1 against white. Every text colour meets WCAG 2.2 AA on paper and on surface.

## Typography

Self-hosted from Fontsource packages pinned in `package.json` (`src/fonts.css` declares only the latin, latin-ext and vietnamese subsets with unicode ranges; nothing is fetched from a font CDN). Source Serif 4: h1, h2, answer text, quoted passages, the question in the composer. Be Vietnam Pro: interface, body copy, tables. JetBrains Mono: locators (page, section, version), counters and small labels. Sizes are fixed per breakpoint, never viewport-scaled: hero 52/44/34/30px, page h1 36/30px, h2 24/22px, h3 16px sans, body 16px, interface 14px, labels 12px mono. Vietnamese rules: display line height at least 1.2 and text 1.55 or more, no letter spacing on lower case, no capitals for labels, headings checked with the longer Vietnamese string, `text-wrap: balance` on headings.

## Layout

A 1200px measure with 32px gutters (20px under 760px, 16px under 360px). The header is a 64px ruled masthead (56px on phones): wordmark, product links, then Sources, History, the EN | VI switch and the boxed account entry. Under 1100px the product links and the language switch move into the menu. Reading columns hold 66 to 72 characters. Lists are ruled rows, not floating cards; admin and operator tables are dense with 44px controls. The minimum supported width is 320px.

## Elevation & Depth

Flat. Hairline rules and 1px borders separate things. The only shadow is a soft one under floating layers (select list, menus, the mobile source sheet) so they read as above the page.

## Shapes

4px chips, 6px controls, 8px cards and panels. No pills. Icons are Lucide at 16 to 20px beside visible labels.

## Components

- Buttons: default is white with a rule border; `.primary` is clay with white text; `.link-button` reads as a link. All are 44px targets.
- Fields: white, 1px `#8c857a` border, ink on hover and focus. Focus is a solid 2px ink outline offset 2px everywhere, including the composer as a whole.
- Composer: a ruled sheet. Mono label, serif question text, tools on a hairline (answer language, Enter hint, Ask). The scope line under it names the school being searched.
- Select: a select-only combobox (`ui/Select.tsx`, WAI-ARIA APG keyboard model) with a squared list.
- Tabs: an underlined row on a hairline; the current tab carries a clay rule.
- Notices: a ruled block with a coloured left edge and words that say what happened.
- Loading: a hairline ring beside announced status text (`ui/Loader.tsx`) and skeletons shaped like the lines and rows that replace them.
- Language: EN | VI as text in the header, the mobile menu and the footer (`LangSwitch`), group name "Site language". The page and its state are kept; the choice is remembered.

## Patterns

- Structured answer: a status line with its icon and a "Why this answer" disclosure (open by default when support is not high: the worded confidence, how many passages were used, the standing limit), then Short answer, What the sources say (up to three quoted passages, numbered, each with "View in context"), Conditions and limits. Not found is a first class answer with next steps.
- Citation chips: numbered mono squares, keyboard reachable, named "Open source citation N: document, version, page or section".
- Split reader: the source column sits beside the answer; a citation opens the reader at its top, on the cited passage. On phones it is a sheet over the answer.
- Worded confidence: High, Medium or Low in words, with a three bar glyph and the number as support. Never colour alone.
- Sign in, sign up and invitation: one split frame, the form card left and the welcome with a labelled fictional example citation right; on phones the card comes first and the example is dropped.
- History: ruled rows grouped Today, This week, Earlier; each row names the question, a snippet, the first cited document and the date.
- People: one screen in one frame, the invite bar over Invitations, then Members, as dense ruled tables with actions on the right.
- States: skeletons shaped like what replaces them, empty states (dashed frame) that teach the one action that fills the screen, no-results states that say why and offer to clear.

## Motion

120 to 180ms fades with a 4px settle (`--dur-xs`, `--dur-sm`, `--dur-md`, mirrored in `ui/motion.ts`). Nothing loops except the loader, pages do not animate on scroll, and there is no pause control because there is no continuous motion. `prefers-reduced-motion` sets `data-motion="off"` on the app shell and removes every animation and transition; the layout is identical without them. The one signature motion: opening a citation brings the source in beside the answer and the cited passage settles with a brief highlight.

## Do's and Don'ts

Do preserve drafts and give accurate failure recovery. Do label example content as an example from the fictional Example University. Do not fabricate sources, metrics, affiliation, authentication or policy answers. Do not use green for anything but evidence. Do not add gradients, glass, pills, glossy effects or scroll choreography. No em or en dashes in user-facing copy.
