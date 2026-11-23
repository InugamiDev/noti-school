import { createSignal } from 'solid-js';

// Design flag. Glass is the only shipped style (owner decision 2026-11-24: no visitor switch).
// ?style=classic (search or hash query) still shows the solid clay style for that page load only.
export type Style = 'classic' | 'glass';
const styles: Style[] = ['classic', 'glass'];

const fromUrl = () => {
  const search = new URLSearchParams(location.search).get('style');
  const hash = new URLSearchParams(location.hash.split('?')[1] ?? '').get('style');
  const value = search ?? hash;
  return styles.includes(value as Style) ? (value as Style) : undefined;
};

// A 'classic' choice saved by the removed footer switch must not stick with no way back.
try {
  localStorage.removeItem('noti.style');
} catch {
  /* Optional. */
}
const [style] = createSignal<Style>(fromUrl() ?? 'glass');
/** True where CSS scroll-driven animations frost the header without an IntersectionObserver. */
export const scrollTimeline = typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()');

export function applyStyle(value: Style) {
  document.documentElement.dataset.style = value;
  // SVG filters inside backdrop-filter are Chromium-only; others get blur without refraction.
  const refract =
    value === 'glass' &&
    typeof CSS !== 'undefined' &&
    CSS.supports('backdrop-filter', 'url(#glass-refract) blur(1px)') &&
    'chrome' in window;
  document.documentElement.dataset.refract = refract ? 'on' : 'off';
}
export { style };
applyStyle(style());
