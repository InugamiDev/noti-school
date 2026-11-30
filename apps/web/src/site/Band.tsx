import type { JSX } from 'solid-js';

// intent: a ruled section of a page. Registrar pages do not animate on scroll: content is present and
// still as it arrives, so nothing here depends on observers or animation support.
// status: done | confidence: high
export function Band(props: { children: JSX.Element; motion?: boolean; class?: string; id?: string }) {
  return (
    <section id={props.id} class={`site-band ${props.class || ''}`}>
      {props.children}
    </section>
  );
}
