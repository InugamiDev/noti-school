import { animate, stagger, type DOMKeyframesDefinition, type AnimationOptions } from 'motion';

// Same gate as the CSS: system reduced motion (data-motion="off") stops every entrance.
export function motionAllowed(element: Element | undefined) {
  if (!element || typeof matchMedia === 'undefined') return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return element.closest('[data-motion]')?.getAttribute('data-motion') !== 'off'
    && document.querySelector('.app-shell')?.getAttribute('data-motion') !== 'off';
}

/** Durations in seconds and the stagger step, mirroring the --dur-* / --stagger tokens in style.css. */
export const dur = { xs: 0.12, sm: 0.15, md: 0.18, lg: 0.18 } as const;
export const step = 0.03;

export const ease = {
  out: [0.2, 0, 0, 1] as const,
  inOut: [0.2, 0, 0, 1] as const,
  spring: [0.2, 0, 0, 1] as const,
};

/** Runs a short entrance only when motion is allowed; content is already in its final state otherwise. */
export function enter(
  target: Element | Element[] | NodeListOf<Element> | undefined,
  keyframes: DOMKeyframesDefinition,
  options: AnimationOptions & { gate?: Element } = {},
) {
  const list = !target ? [] : target instanceof Element ? [target] : [...target];
  if (!list.length || !motionAllowed(options.gate ?? list[0])) return undefined;
  const { gate: _gate, ...rest } = options;
  return animate(list, keyframes, { duration: dur.md, ease: ease.out, ...rest });
}

/** Draws the eye to something already on screen: a brief dip in opacity, never a layout change. */
export function pulse(target: Element | undefined, options: AnimationOptions = {}) {
  return enter(target, { opacity: [0.55, 1] }, { duration: dur.md, ease: ease.out, ...options });
}

export { animate, stagger };
