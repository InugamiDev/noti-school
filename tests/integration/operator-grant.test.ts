import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { guardedDatabase, guardedRuntimeDatabase } from '../../scripts/database.js';
import { bootstrap, grantOperator, operator, retainPersonalData } from '../../scripts/operator.js';
import { secret } from '../auth/helpers.js';

// intent: platform-operator grants, bootstrap provenance and invitation-address retention (self-serve SaaS,
// 2026-11-24) against the dedicated noti_school_test_api_saas database (own cluster/port, never the live one).
// status: done | next: none | confidence: high
const port = process.env.NOTI_SAAS_DB_PORT;
const url = (role: string) => `postgresql://noti_school_${role}:synthetic-test-only@127.0.0.1:${port}/noti_school_test_api_saas`;
const ack = { NOTI_OPERATOR_ACK: 'dedicated-noti-school', NOTI_TEST_ACK: 'disposable-noti-school' };
function guard() {
  assert.equal(process.env.NOTI_TEST_ACK, 'disposable-noti-school', 'Explicit dedicated test acknowledgement required');
  assert.ok(port && /^[0-9]{4,5}$/.test(port), 'NOTI_SAAS_DB_PORT must name the disposable test cluster');
}
const env = () => ({
  ...ack, DATABASE_URL: url('api'), NOTI_MIGRATION_URL: url('migrator'), AUTH_DATABASE_URL: url('auth'), NOTI_AUTH_MIGRATION_URL: url('auth_migrator'),
});

test('grant-operator reads identity read-only, writes as the migration role, audits once and is idempotent', async () => {
  guard();
  const auth = await guardedRuntimeDatabase(url('auth'), url('auth_migrator'), 'auth', true);
  const migrator = await guardedDatabase(url('migrator'), 'migrator', true);
  const runtime = await guardedRuntimeDatabase(url('api'), url('migrator'), 'api', true);
  const directory = await mkdtemp(`${tmpdir()}/noti-grant-`);
  const tag = randomUUID().slice(0, 8);
  const [verified, unverified] = [`op-${tag}@example.invalid`, `unverified-${tag}@example.invalid`];
  const [verifiedId, unverifiedId] = [`synthetic-op-${tag}`, `synthetic-unverified-${tag}`];
  try {
    for (const [id, email, ok] of [[verifiedId, verified, true], [unverifiedId, unverified, false]] as const)
      await auth.query('INSERT INTO auth."user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$2,$3,$4,now(),now())', [id, 'Synthetic', email, ok]);
    // Runtime roles cannot grant operators; only the migration role can.
    await assert.rejects(runtime.query("INSERT INTO product.platform_operators(user_id,granted_by) VALUES('x','x')"));

    const write = async (name: string, value: unknown) => { const file = `${directory}/${name}.json`; await writeFile(file, JSON.stringify(value), { mode: 0o600 }); return file; };
    // Acknowledgement and strict input are required; no identity means nothing is written.
    await assert.rejects(operator(['grant-operator', await write('ack', { email: verified })], { ...env(), NOTI_OPERATOR_ACK: '' }));
    await assert.rejects(operator(['grant-operator', await write('extra', { email: verified, role: 'admin' })], env()));
    await assert.rejects(operator(['grant-operator', await write('unknown', { email: `nobody-${tag}@example.invalid` })], env()));
    await assert.rejects(operator(['grant-operator', await write('unverified', { email: unverified })], env()), 'unverified identities are refused');
    await assert.rejects(grantOperator(auth, migrator, { email: 'not-an-email' }));
    assert.equal((await migrator.query('SELECT 1 FROM product.platform_operators WHERE user_id=ANY($1)', [[verifiedId, unverifiedId]])).rowCount, 0);

    // The CLI prints neither the address nor the identity id, matching the address case-insensitively.
    const input = await write('grant', { email: verified.toUpperCase() });
    const cli = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/operator.ts', 'grant-operator', input], {
      cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, ...env() },
    });
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout), { granted: true, already_operator: false });
    for (const secretText of [verified, verifiedId, url('migrator'), 'synthetic-test-only']) assert.equal((cli.stdout + cli.stderr).includes(secretText), false);
    const row = (await migrator.query('SELECT granted_by FROM product.platform_operators WHERE user_id=$1', [verifiedId])).rows[0];
    assert.equal(row?.granted_by, 'operator-cli');
    // Idempotent: a repeat neither re-grants nor re-audits.
    assert.deepEqual(await operator(['grant-operator', input], env()), { granted: false, already_operator: true });
    const audits = await migrator.query("SELECT actor,institution_id FROM product.audit_events WHERE action='operator_granted' AND subject=$1", [verifiedId]);
    assert.deepEqual(audits.rows, [{ actor: 'operator-cli', institution_id: null }]);
    // The runtime role sees the grant (the API's `operator` flag reads exactly this).
    assert.equal((await runtime.query('SELECT 1 FROM product.platform_operators WHERE user_id=$1', [verifiedId])).rowCount, 1);
  } finally {
    await migrator.query('DELETE FROM product.platform_operators WHERE user_id=ANY($1)', [[verifiedId, unverifiedId]]);
    await auth.query('DELETE FROM auth."user" WHERE id=ANY($1)', [[verifiedId, unverifiedId]]);
    await auth.end(); await migrator.end(); await runtime.end(); await rm(directory, { recursive: true, force: true });
  }
});

test('bootstrap records provenance and retention erases addresses of expired invitations only', async () => {
  guard();
  const runtime = await guardedRuntimeDatabase(url('api'), url('migrator'), 'api', true);
  const directory = await mkdtemp(`${tmpdir()}/noti-bootstrap-`);
  const institution = randomUUID(), live = randomUUID(), expired = randomUUID(), redeemedLater = randomUUID();
  try {
    const issued = await bootstrap(runtime, { email: `boot-${institution}@example.invalid`, role: 'student', output: `${directory}/invitation.json` }, secret);
    const via = await runtime.query("SELECT m.via,m.created_at IS NOT NULL AS stamped FROM product.memberships m JOIN product.invitations i ON i.institution_id=m.institution_id AND i.created_by=m.user_id WHERE i.id=$1", [issued.invitation_id]);
    assert.deepEqual(via.rows, [{ via: 'bootstrap', stamped: true }]);
    assert.equal(JSON.parse(await readFile(`${directory}/invitation.json`, 'utf8')).email.startsWith('boot-'), true);

    await runtime.query("INSERT INTO product.institutions(id,slug,name,coverage) VALUES($1,$2,'Synthetic retention','none')", [institution, `retention-${institution}`]);
    const insert = (id: string, email: string, hours: number) => runtime.query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,email) VALUES($1,$2,$3,$4,'student',now()+$5*interval '1 hour','synthetic',$6)", [id, institution, randomUUID().replaceAll('-', '').repeat(2), 'f'.repeat(64), hours, email]);
    await insert(live, 'live@example.invalid', 24);
    await insert(expired, 'expired@example.invalid', -1);
    await insert(redeemedLater, 'old@example.invalid', -2);
    const result = await retainPersonalData(runtime, { days: 30, limit: 100 });
    assert.ok((result.addresses ?? 0) >= 2);
    const emails = await runtime.query('SELECT id,email FROM product.invitations WHERE institution_id=$1', [institution]);
    const by = new Map(emails.rows.map(r => [r.id, r.email]));
    assert.equal(by.get(live), 'live@example.invalid', 'unexpired invitations keep their address');
    assert.equal(by.get(expired), null);
    assert.equal(by.get(redeemedLater), null);
    // Bounded: a limit of one erases at most one address per run.
    await insert(randomUUID(), 'a@example.invalid', -1);
    await insert(randomUUID(), 'b@example.invalid', -1);
    assert.equal((await retainPersonalData(runtime, { days: 30, limit: 1 })).addresses, 1);
  } finally { await runtime.end(); await rm(directory, { recursive: true, force: true }); }
});
