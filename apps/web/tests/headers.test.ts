import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// intent: the CSP in public/_headers allows the splash script in index.html by its sha256 hash.
//         Any edit to that inline script must update the hash, or the splash never leaves.
// status: done | next: none | confidence: high
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('CSP allows exactly the inline scripts in index.html', () => {
  const html = read('../index.html');
  const headers = read('../public/_headers');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
  assert.ok(inline.length > 0);
  for (const body of inline) {
    const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
    assert.ok(headers.includes(hash), `missing CSP hash ${hash}`);
  }
  assert.match(headers, /Strict-Transport-Security: max-age=31536000/);
  assert.match(headers, /frame-ancestors 'none'/);
});
