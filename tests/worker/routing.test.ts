import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFor } from '../../infra/worker/src/index.ts';

// The public edge must never forward loopback-only service routes (critique 2026-11-24).
test('worker routes: api and health to origin, /internal refused, everything else to assets', () => {
  for (const path of ['/api/v1/capabilities', '/api/auth/sign-in/email', '/readyz', '/healthz']) assert.equal(routeFor(path), 'origin', path);
  for (const path of ['/internal', '/internal/', '/internal/users/lookup', '/internal/accounts/delete']) assert.equal(routeFor(path), 'refuse', path);
  for (const path of ['/', '/index.html', '/assets/index-abc.js', '/api', '/internalx', '/brand/favicon.svg']) assert.equal(routeFor(path), 'assets', path);
});

test('www redirect keeps path, query and hash target on the apex over https', async () => {
  const { apexUrl } = await import('../../infra/worker/src/www.ts');
  assert.equal(apexUrl('http://www.noti.school/'), 'https://noti.school/');
  assert.equal(apexUrl('https://www.noti.school/pricing?x=1'), 'https://noti.school/pricing?x=1');
});
