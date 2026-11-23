import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseTarget, parseEnvironment } from '../../packages/contracts/src/env.js';

test('blank configuration safely disables providers and protected capabilities', () => {
  const result = parseEnvironment({ OPENAI_API_KEY: '', TYPESAFE_API_KEY: '' });
  assert.equal(result.env.AI_MODE, 'disabled');
  assert.equal(result.env.AI_LIVE_CALLS_ENABLED, false);
  assert.equal(result.configured.providers, false);
  assert.equal(result.configured.core, false);
});
test('OpenAI is default; explicit Jev needs its own configuration, without fallback', () => {
  const input = {
    AI_MODE: 'live',
    AI_LIVE_CALLS_ENABLED: 'true',
    OPENAI_API_KEY: 'fixture',
    OPENAI_CHAT_MODEL: 'fixture-model',
  };
  assert.equal(parseEnvironment(input).env.EVIDENCE_PROVIDER, 'openai');
  assert.equal(parseEnvironment(input).configured.providers, true);
  assert.equal(
    parseEnvironment({ ...input, EVIDENCE_PROVIDER: 'jev' }).configured.providers,
    false,
  );
  assert.equal(
    parseEnvironment({ ...input, EVIDENCE_PROVIDER: 'jev', TYPESAFE_API_KEY: 'fixture' }).configured
      .providers,
    true,
  );
  assert.throws(() => parseEnvironment({ ...input, EVIDENCE_PROVIDER: 'fallback' }));
});
test('service-specific validation does not require sharing private credentials', () => {
  const internal = 'synthetic-internal-secret-at-least-32-characters';
  assert.equal(
    parseEnvironment(
      {
        DATABASE_URL: 'postgresql://noti_school_api:fixture@127.0.0.1/noti_school',
        INTERNAL_AUTH_SECRET: internal,
      },
      'api',
    ).configured.core,
    true,
  );
  assert.equal(
    parseEnvironment(
      {
        AUTH_DATABASE_URL: 'postgresql://noti_school_auth:fixture@127.0.0.1/noti_school',
        BETTER_AUTH_SECRET: internal,
        INTERNAL_AUTH_SECRET: internal,
      },
      'auth',
    ).configured.core,
    true,
  );
});
test('reject unsafe production, proxy, mode and credential settings', () => {
  for (const input of [
    { NODE_ENV: 'production', APP_ORIGIN: 'http://noti.school' },
    { NODE_ENV: 'production', APP_ORIGIN: 'https://noti.school', AI_MODE: 'mock' },
    { AI_MODE: 'live' },
    { AI_LIVE_CALLS_ENABLED: 'yes' },
    { AI_MONTHLY_BUDGET_USD: '51' },
    { API_BIND_ADDRESS: '0.0.0.0:3810' },
    { AUTH_INTERNAL_URL: 'http://evil.invalid' },
    { BETTER_AUTH_SECRET: 'short' },
    { VITE_OPENAI_API_KEY: 'fixture' },
    { APP_ORIGIN: 'https://noti.school/path' },
    { AUTH_PORT: '3911', AUTH_INTERNAL_URL: 'http://127.0.0.1:3911' },
    { NODE_ENV: 'production', APP_ORIGIN: 'https://noti.school', API_BIND_ADDRESS: '127.0.0.1:3910', API_INTERNAL_URL: 'http://127.0.0.1:3910' },
    { NODE_ENV: 'test', API_BIND_ADDRESS: '0.0.0.0:3910', API_INTERNAL_URL: 'http://0.0.0.0:3910' },
    { NODE_ENV: 'test', AUTH_PORT: '80', AUTH_INTERNAL_URL: 'http://127.0.0.1:80' },
    { NODE_ENV: 'test', AUTH_PORT: '3911' },
    { REGISTRATION_MODE: 'open' },
    { TRUSTED_PROXY: 'any' },
    { TRUSTED_PROXY: 'cloudflare' },
    { TRUSTED_PROXY: 'cloudflare', EDGE_SECRET: 'short' },
    { NODE_ENV: 'test', APP_ORIGIN: 'https://noti.school' },
    { NODE_ENV: 'test', DATABASE_URL: 'postgresql://noti_school_api:fixture@127.0.0.1/noti_school' },
  ])
    assert.throws(() => parseEnvironment(input));
});
test('tests alone may move both services to other loopback ports; defaults stay fixed', () => {
  const moved = parseEnvironment({ NODE_ENV: 'test', API_BIND_ADDRESS: '127.0.0.1:3910', API_INTERNAL_URL: 'http://127.0.0.1:3910', AUTH_PORT: '3911', AUTH_INTERNAL_URL: 'http://127.0.0.1:3911' });
  assert.equal(moved.env.AUTH_PORT, '3911');
  const fixed = parseEnvironment({});
  assert.equal(fixed.env.API_BIND_ADDRESS, '127.0.0.1:3810');
  assert.equal(fixed.env.REGISTRATION_MODE, 'invite_only');
  assert.equal(fixed.env.TRUSTED_PROXY, 'none');
  assert.equal(parseEnvironment({ REGISTRATION_MODE: 'institution_domains', TRUSTED_PROXY: 'cloudflare', EDGE_SECRET: 'e'.repeat(32) }).env.REGISTRATION_MODE, 'institution_domains');
  assert.equal(parseEnvironment({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://noti_school_api:fixture@127.0.0.1/noti_school_test_x' }).env.NODE_ENV, 'test');
});
test('migration target guard rejects shared DBs, remote hosts, role confusion and override options', () => {
  const ok = 'postgresql://noti_school_migrator:fixture@127.0.0.1/noti_school_test_foundation';
  assert.equal(databaseTarget(ok, 'migrator', true).database, 'noti_school_test_foundation');
  for (const raw of [
    ok.replace('noti_school_test_foundation', 'postgres'),
    ok.replace('127.0.0.1', 'db.example'),
    ok.replace('noti_school_migrator', 'postgres'),
    ok + '?options=-csearch_path=public',
    ok.replace('noti_school_test_foundation', 'noti_school'),
  ])
    assert.throws(() => databaseTarget(raw, 'migrator', true));
});
test('web discovery settings: pinned Jev model, bounded limits and thresholds, server-side key', () => {
  const live = {
    AI_MODE: 'live',
    AI_LIVE_CALLS_ENABLED: 'true',
    OPENAI_API_KEY: 'fixture',
    OPENAI_CHAT_MODEL: 'fixture-model',
  };
  const defaults = parseEnvironment({}).env;
  assert.equal(defaults.JEV_MODEL, 'jev-1.14.0');
  assert.equal(defaults.TINYFISH_DAILY_SEARCH_LIMIT, 1000);
  assert.equal(defaults.TINYFISH_DAILY_FETCH_LIMIT, 300);
  assert.equal(defaults.WEB_EVIDENCE_MIN_CONFIDENCE, 0.6);
  assert.equal(defaults.GRAPH_AUTO_APPROVE, 0.9);
  assert.equal(defaults.TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE, 200);
  assert.equal(defaults.TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE, 60);
  const set = parseEnvironment({ TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE: '7', GRAPH_AUTO_APPROVE: '0.85' }).env;
  assert.equal(set.TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE, 7);
  assert.equal(set.GRAPH_AUTO_APPROVE, 0.85);
  assert.equal(parseEnvironment({ JEV_MODEL: 'jev-1.13.0' }).env.JEV_MODEL, 'jev-1.13.0');
  assert.equal(parseEnvironment(live).configured.discovery, false);
  assert.equal(parseEnvironment({ ...live, TINYFISH_API_KEY: 'fixture' }).configured.discovery, false);
  assert.equal(
    parseEnvironment({ ...live, TINYFISH_API_KEY: 'fixture', TYPESAFE_API_KEY: 'fixture' }).configured.discovery,
    true,
  );
  for (const input of [
    { JEV_MODEL: 'jev-latest' },
    { JEV_MODEL: 'jev-1.14' },
    { TINYFISH_DAILY_SEARCH_LIMIT: '0' },
    { TINYFISH_DAILY_SEARCH_LIMIT: '12001' },
    { TINYFISH_DAILY_FETCH_LIMIT: '1001' },
    { WEB_EVIDENCE_MIN_CONFIDENCE: '1.5' },
    { GRAPH_AUTO_APPROVE: '-0.1' },
    { VITE_TINYFISH_API_KEY: 'fixture' },
    { TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE: '0' },
    { TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE: '1001' },
  ])
    assert.throws(() => parseEnvironment(input), JSON.stringify(input));
});
test('web numeric settings accept only plain decimals, exactly as the Rust config does', () => {
  const integers = [
    'TINYFISH_DAILY_SEARCH_LIMIT',
    'TINYFISH_DAILY_FETCH_LIMIT',
    'TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE',
    'TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE',
  ];
  const probabilities = ['WEB_EVIDENCE_MIN_CONFIDENCE', 'GRAPH_AUTO_APPROVE'];
  // Exponent, sign, hex, whitespace, fractions for integers, and non-plain decimal forms.
  for (const key of integers)
    for (const raw of ['1e3', '+5', '-5', '0x10', ' 5', '5 ', '5\t', '5.0', '5_0', 'Infinity', 'NaN'])
      assert.throws(() => parseEnvironment({ [key]: raw }), `${key}=${JSON.stringify(raw)}`);
  for (const key of probabilities)
    for (const raw of ['9e-1', '1E0', '+0.6', '-0', '0x1', ' 0.6 ', '0.6\n', '.6', '6.', '0,6', 'NaN', 'Infinity', '1.01'])
      assert.throws(() => parseEnvironment({ [key]: raw }), `${key}=${JSON.stringify(raw)}`);
  for (const key of integers) assert.equal(parseEnvironment({ [key]: '5' }).env[key as 'TINYFISH_DAILY_FETCH_LIMIT'], 5);
  for (const key of probabilities)
    for (const [raw, value] of [['0', 0], ['1', 1], ['0.75', 0.75], ['1.0', 1]] as const)
      assert.equal(parseEnvironment({ [key]: raw }).env[key as 'GRAPH_AUTO_APPROVE'], value);
});
