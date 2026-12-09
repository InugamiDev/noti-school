import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { ArrowUpRight, ChevronDown, Menu, X } from 'lucide-solid';
import { fill, t, type StringKey } from '../ui/i18n';
import type { Lang } from '../ui/format';

export const sitePages = {
  '/': [
    'Answers with sources',
    'Your university questions, answered with sources. An independent pilot for students and university staff.',
  ],
  '/product': [
    'Product',
    'Follow a question from answer to source passage, document version and feedback.',
  ],
  '/students': [
    'For students',
    'Find university information, check its source and know when to ask for help.',
  ],
  '/universities': [
    'For universities',
    'Explore a considered approach to source approval, document updates and student feedback.',
  ],
  '/pricing': [
    'Pricing and pilot access',
    'Pilot access is limited. Public pricing and paid plans have not been announced.',
  ],
  '/about': [
    'About noti.school',
    'An independent project making university information easier to find and inspect.',
  ],
  '/help': [
    'Help',
    'Practical help with questions, sources, account access and unavailable answers.',
  ],
  '/contact': [
    'Contact',
    'Get in touch about access, your institution’s documents or a problem with an answer.',
  ],
  '/security': [
    'Security',
    'How noti.school controls access to accounts, documents and answers.',
  ],
  '/privacy': [
    'Pilot privacy notice',
    'Read the draft notice on account data, questions, source passages and external processing.',
  ],
  '/terms': [
    'Pilot terms draft',
    'Understand the limits of an independent university information assistant.',
  ],
  '/changelog': [
    'Changelog',
    'Changes you can see in the pilot, newest first.',
  ],
} as const;

export type SiteRoute = keyof typeof sitePages;
export function isSiteRoute(route: string): route is SiteRoute {
  return Object.hasOwn(sitePages, route);
}

// Labels are i18n keys: the header and footer follow the language the visitor chose.
type NavLink = readonly [label: StringKey | 'GitHub', path: string];
const productLinks: readonly NavLink[] = [
  ['navProduct', '/product'],
  ['navStudents', '/students'],
  ['navUniversities', '/universities'],
  ['navPricing', '/pricing'],
];
const resourceLinks: readonly NavLink[] = [
  ['navHelp', '/help'],
  ['navAbout', '/about'],
  ['navChangelog', '/changelog'],
  ['navSecurity', '/security'],
  ['navContact', '/contact'],
];
const linkText = (lang: Lang, label: NavLink[0]) => (label === 'GitHub' ? label : t(lang, label));

// intent: preserve direct workspace entry while expanding product navigation; status: implemented.
export function SiteHeader(props: { route: string; signedIn: boolean; app?: boolean; lang: Lang; setLang: (lang: Lang) => void }) {
  const label = (key: StringKey) => t(props.lang, key);
  const [open, setOpen] = createSignal(false);
  const [resources, setResources] = createSignal(false);
  let header!: HTMLElement;
  let toggle!: HTMLButtonElement;
  let resourceToggle!: HTMLButtonElement;
  const close = () => {
    setOpen(false);
    setResources(false);
  };
  createEffect(() => {
    void props.route;
    close();
  });
  const outside = (event: PointerEvent) => {
    if (event.target instanceof Node && !header.contains(event.target)) close();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    if (open()) {
      close();
      toggle.focus();
    } else if (resources()) {
      close();
      resourceToggle.focus();
    }
  };
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escape);
  const desktop = matchMedia('(min-width: 1100px)');
  desktop.addEventListener('change', close);
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside);
    document.removeEventListener('keydown', escape);
    desktop.removeEventListener('change', close);
  });
  return (
    <header
      class="site-header"
      lang={props.lang}
      classList={{ 'site-header-app': !!props.app }}
      ref={(node) => {
        header = node;
      }}
      onFocusOut={(event) => {
        if (event.relatedTarget instanceof Node && !header.contains(event.relatedTarget)) close();
      }}
    >
      <a class="wordmark" href="#/" aria-label={label('navHome')}>
        <svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
          <rect width="64" height="64" rx="16" />
          <path d="M17 49V21M17 33q0-12 11-12t11 12v16" />
          <circle cx="51" cy="44.5" r="5.5" />
        </svg>
      </a>
      <nav class="site-desktop" aria-label={label('navProductLabel')}>
        <For each={productLinks}>
          {([name, path]) => (
            <a href={`#${path}`} aria-current={props.route === path ? 'page' : undefined}>
              {linkText(props.lang, name)}
            </a>
          )}
        </For>
        <div class="site-resources">
          <button
            ref={(node) => {
              resourceToggle = node;
            }}
            aria-expanded={resources()}
            aria-controls="site-resources"
            onClick={() => setResources((v) => !v)}
          >
            {label('navResources')} <ChevronDown size={14} />
          </button>
          <Show when={resources()}>
            <div class="site-resource-menu" id="site-resources">
              <For each={resourceLinks}>
                {([name, path]) => (
                  <a href={`#${path}`} onClick={close}>
                    {linkText(props.lang, name)}
                  </a>
                )}
              </For>
            </div>
          </Show>
        </div>
      </nav>
      <nav class="site-workspace" aria-label={label('navMainLabel')}>
        {/* One tap switches the whole interface; the short code keeps the bar narrow on phones. */}
        <button
          class="site-lang"
          lang={props.lang === 'vi' ? 'en' : 'vi'}
          aria-label={props.lang === 'vi' ? 'Switch to English' : 'Chuyển sang tiếng Việt'}
          title={props.lang === 'vi' ? 'English' : 'Tiếng Việt'}
          onClick={() => props.setLang(props.lang === 'vi' ? 'en' : 'vi')}
        >
          {/* intent: both languages are visible so the control reads as a switch, not a stray "VI". */}
          <span class="site-lang-opt" classList={{ on: props.lang === 'en' }} aria-hidden="true">EN</span>
          <span class="site-lang-opt" classList={{ on: props.lang === 'vi' }} aria-hidden="true">VI</span>
        </button>
        {/* Sources and History need an account; signed-out visitors would only be sent to sign in. */}
        <Show when={props.signedIn}>
          <a class="site-bar-link" href="#/sources" aria-current={props.route.startsWith('/sources') ? 'page' : undefined}>
            {label('navSources')}
          </a>
          <a class="site-bar-link" href="#/history" aria-current={props.route.startsWith('/history') ? 'page' : undefined}>
            {label('navHistory')}
          </a>
        </Show>
        {/* A signed-out visitor on the account page is already at sign-in, so the pill would point at itself. */}
        <Show when={props.signedIn || !props.route.startsWith('/auth')}>
          <a
            class="site-account"
            href="#/auth"
            aria-current={props.route.startsWith('/auth') ? 'page' : undefined}
          >
            {label(props.signedIn ? 'navAccount' : 'signIn')}
          </a>
        </Show>
        <button
          class="site-menu-toggle"
          ref={(node) => {
            toggle = node;
          }}
          aria-label={label(open() ? 'navClose' : 'navOpen')}
          aria-expanded={open()}
          aria-controls="site-mobile-navigation"
          onClick={() => setOpen((v) => !v)}
        >
          {open() ? <X size={20} /> : <Menu size={20} />}
        </button>
      </nav>
      <Show when={open()}>
        <nav id="site-mobile-navigation" class="site-mobile" aria-label={label('navSiteLabel')}>
          {/* On phones the bar keeps only the logo, Account and this menu; the rest lives here. */}
          <div class="site-mobile-workspace">
            <Show when={props.signedIn}>
              <a href="#/sources" onClick={close} aria-current={props.route.startsWith('/sources') ? 'page' : undefined}>
                {label('navSources')}
              </a>
              <a href="#/history" onClick={close} aria-current={props.route.startsWith('/history') ? 'page' : undefined}>
                {label('navHistory')}
              </a>
            </Show>
            <button class="site-mobile-lang" lang={props.lang === 'vi' ? 'en' : 'vi'} onClick={() => { props.setLang(props.lang === 'vi' ? 'en' : 'vi'); close(); }}>
              {props.lang === 'vi' ? 'English' : 'Tiếng Việt'}
            </button>
          </div>
          <div>
            <span>{label('navExplore')}</span>
            <For each={productLinks}>
              {([name, path]) => (
                <a
                  href={`#${path}`}
                  onClick={close}
                  aria-current={props.route === path ? 'page' : undefined}
                >
                  {linkText(props.lang, name)}
                </a>
              )}
            </For>
          </div>
          <div>
            <span>{label('navResources')}</span>
            <For each={resourceLinks}>
              {([name, path]) => (
                <a
                  href={`#${path}`}
                  onClick={close}
                  aria-current={props.route === path ? 'page' : undefined}
                >
                  {linkText(props.lang, name)}
                </a>
              )}
            </For>
          </div>
        </nav>
      </Show>
    </header>
  );
}

const footerGroups: readonly { title: StringKey; links: readonly NavLink[] }[] = [
  { title: 'navProduct', links: productLinks },
  {
    title: 'navResources',
    links: [
      ['browseSources', '/sources'],
      ['navHelp', '/help'],
      ['navChangelog', '/changelog'],
    ],
  },
  {
    title: 'footerProject',
    links: [
      ['navAbout', '/about'],
      ['navContact', '/contact'],
      ['GitHub', 'https://github.com/InugamiDev'],
    ],
  },
  {
    title: 'footerTrust',
    links: [
      ['navSecurity', '/security'],
      ['footerPrivacy', '/privacy'],
      ['footerTerms', '/terms'],
    ],
  },
];

// Owner decision 2026-11-24: no footer motion or style switches. The hero's own pause control and
// the system reduced-motion setting still stop site motion.
export function SiteFooter(props: { slim?: boolean; lang: Lang }) {
  const label = (key: StringKey) => t(props.lang, key);
  return (
    <footer class="site-footer" lang={props.lang} classList={{ 'site-footer-slim': !!props.slim }}>
      <Show when={!props.slim}>
      <div class="site-footer-top">
        <div class="site-footer-intro">
          <a class="site-footer-brand" href="#/">
            noti.school
          </a>
          <p>
            {label('footerTagline1')}
            <br />
            {label('footerTagline2')}
          </p>
          <p class="site-fine">
            {label('footerIndependent1')}
            <br />
            {label('footerIndependent2')}
          </p>
        </div>
        <For each={footerGroups}>
          {(group) => (
            <nav aria-label={fill(label('footerGroup'), { group: label(group.title) })}>
              <h2>{label(group.title)}</h2>
              <For each={group.links}>
                {([name, path]) => (
                  <a href={path.startsWith('https:') ? path : `#${path}`}>
                    {linkText(props.lang, name)}
                    {path.startsWith('https:') && <ArrowUpRight size={14} />}
                  </a>
                )}
              </For>
            </nav>
          )}
        </For>
      </div>
      </Show>
      <div class="site-footer-bottom">
        <Show
          when={!props.slim}
          fallback={
            <>
              <a class="site-footer-mini-brand" href="#/">noti.school</a>
              <a href="#/help">{label('navHelp')}</a>
              <a href="#/privacy">{label('footerPrivacy')}</a>
              <a href="#/terms">{label('footerTerms')}</a>
            </>
          }
        >
          <a href="#/admin">{label('footerInstitutions')}</a>
          <a href="#/universities">{label('footerRequestSpace')}</a>
          <a href="#/contact">{label('footerEnquiries')}</a>
        </Show>
      </div>
    </footer>
  );
}
