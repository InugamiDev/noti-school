import { For, type JSX } from 'solid-js';

/** A hairline ring beside announced status text. Decorative; still when motion is off. */
export function Loader(props: { size?: 'sm' | 'md'; class?: string }) {
  return <span class={`loader loader-${props.size ?? 'md'} ${props.class ?? ''}`} aria-hidden="true" />;
}

/** Visible, announced progress text with the loader. */
export function LoadingStatus(props: { children: JSX.Element; class?: string }) {
  return (
    <p role="status" class={`loading-status ${props.class ?? ''}`}>
      <Loader size="sm" />
      <span>{props.children}</span>
    </p>
  );
}

/** Placeholder lines shaped like the content that will replace them. */
export function SkeletonLines(props: { lines?: number; class?: string }) {
  const widths = ['96%', '88%', '72%', '91%', '64%'];
  return (
    <div class={`skeleton-lines ${props.class ?? ''}`} aria-hidden="true">
      <For each={Array.from({ length: props.lines ?? 3 }, (_, i) => widths[i % widths.length])}>
        {(width) => <span class="skeleton-line" style={{ width }} />}
      </For>
    </div>
  );
}

/** Card-shaped placeholders for list rows. With a label the group is announced; without, it is decorative. */
export function SkeletonList(props: { rows?: number; label?: string; class?: string }) {
  return (
    <div
      class={`skeleton-list ${props.class ?? ''}`}
      role={props.label ? 'status' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : 'true'}
    >
      <For each={Array.from({ length: props.rows ?? 3 })}>
        {(_, i) => (
          <div class="skeleton-card" aria-hidden="true">
            <span class="skeleton-dot" />
            <div>
              <span class="skeleton-line" style={{ width: i() % 2 ? '58%' : '74%' }} />
              <span class="skeleton-line short" style={{ width: i() % 2 ? '36%' : '44%' }} />
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
