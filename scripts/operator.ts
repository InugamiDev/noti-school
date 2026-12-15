import { randomBytes, randomUUID, createHash, createHmac } from 'node:crypto';
import { open, unlink, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, dirname, basename } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { z } from 'zod';
import type pg from 'pg';
import { guardedDatabase, guardedRuntimeDatabase } from './database.js';

// intent: explicit operator actions, never boot hooks; status: implemented.
// next: coordinator supplies reviewed targets, recipients and prices outside this rehearsal.
export const Bootstrap = z.strictObject({
  email: z.email().max(254).transform(v => v.trim().toLowerCase()),
  role: z.enum(['admin', 'student']), output: z.string().min(1),
  expires_hours: z.number().int().min(1).max(168).default(24),
});
// intent: grant platform-operator rights (review institution requests, verify email domains) to an
// existing, verified Better Auth identity. Never a boot hook; the address is only ever read, not stored.
export const GrantOperator = z.strictObject({ email: z.email().max(254).transform(v => v.trim().toLowerCase()) });
export const Price = z.strictObject({
  id: z.string().min(1).max(200), provider: z.enum(['openai', 'jev']),
  model: z.string().trim().min(1).max(200),
  component: z.enum(['input_tokens', 'output_tokens', 'embedding_tokens', 'search_calls', 'search_content_tokens', 'jev_input_tokens', 'jev_output_tokens']),
  units: z.literal('micro_usd_per_million_units'),
  micro_usd_per_million_units: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  effective_at: z.iso.datetime({ offset: true }), valid_until: z.iso.datetime({ offset: true }),
  source_url: z.url({ protocol: /^https$/ }).refine(v => { const u = new URL(v); return !u.username && !u.password; }),
}).refine(v => Date.parse(v.valid_until) > Date.parse(v.effective_at), 'Invalid price window')
  .refine(v => (v.provider === 'jev') === v.component.startsWith('jev_'), 'Provider/component mismatch')
  // Jev rows must name an exact pinned model (as JEV_MODEL does); dated rows are still operator-supplied.
  .refine(v => v.provider !== 'jev' || ['jev-1.14.0', 'jev-1.13.0'].includes(v.model), 'Unpinned Jev model');

export async function bootstrap(client: pg.Client, input: unknown, secret: string) {
  const value = Bootstrap.parse(input);
  if (secret.length < 32) throw new Error('Dedicated internal invitation hashing secret required');
  const output = resolve(await realpath(dirname(value.output)), basename(value.output));
  const inside = relative(await realpath(fileURLToPath(new URL('../', import.meta.url))), output);
  if (!isAbsolute(value.output) || !(inside === '..' || inside.startsWith('../'))) throw new Error('Private output must be an absolute path outside the checkout');
  const file = await open(output, 'wx', 0o600);
  const token = randomBytes(32).toString('base64url');
  const institution = randomUUID(), invitation = randomUUID();
  // This random non-login principal exists solely to authorize this operator-issued invitation.
  const issuer = `operator:${randomUUID()}`;
  try {
    await file.chmod(0o600);
    await client.query('BEGIN');
    const result = await client.query<{ id: string }>("INSERT INTO product.institutions(id,slug,name,coverage) VALUES($1,'hcmiu','HCMIU','none') ON CONFLICT(slug) DO NOTHING RETURNING id", [institution]);
    const id = result.rows[0]?.id ?? (await client.query<{ id: string }>("SELECT id FROM product.institutions WHERE slug='hcmiu'")).rows[0]!.id;
    await client.query("INSERT INTO product.memberships(institution_id,user_id,role,via) VALUES($1,$2,'admin','bootstrap')", [id, issuer]);
    await client.query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by) VALUES($1,$2,$3,$4,$5,now()+$6*interval '1 hour',$7)", [
      invitation, id, createHash('sha256').update(token).digest('hex'),
      createHmac('sha256', secret).update(value.email).digest('hex'), value.role, value.expires_hours, issuer,
    ]);
    await file.writeFile(JSON.stringify({ institution_id: id, invitation_id: invitation, token, email: value.email, role: value.role }) + '\n');
    await file.sync();
    await client.query('COMMIT');
    return { institution_id: id, invitation_id: invitation };
  } catch (error) {
    try { await client.query('ROLLBACK'); } finally { await unlink(output); }
    throw error;
  } finally { await file.close(); }
}

// status: implemented; next: coordinator names the first operator. `auth` is a read-only runtime
// connection to the Better Auth schema; `product` must be the migration role (runtime roles can only
// SELECT platform_operators). Idempotent: an existing operator is reported, not re-granted or re-audited.
export async function grantOperator(auth: pg.Client, product: pg.Client, input: unknown) {
  const { email } = GrantOperator.parse(input);
  await auth.query('BEGIN READ ONLY');
  let user: string;
  try {
    const found = await auth.query<{ id: string; verified: boolean }>('SELECT id, "emailVerified" AS verified FROM auth."user" WHERE lower(email) = $1', [email]);
    if (found.rowCount !== 1 || !found.rows[0]!.verified) throw new Error('No single verified identity for that address');
    user = found.rows[0]!.id;
  } finally { await auth.query('ROLLBACK'); }
  await product.query('BEGIN');
  try {
    const inserted = await product.query("INSERT INTO product.platform_operators(user_id,granted_by) VALUES($1,'operator-cli') ON CONFLICT(user_id) DO NOTHING RETURNING user_id", [user]);
    if (inserted.rowCount === 1) await product.query("INSERT INTO product.audit_events(institution_id,actor,action,subject) VALUES(NULL,'operator-cli','operator_granted',$1)", [user]);
    await product.query('COMMIT');
    return { granted: inserted.rowCount === 1, already_operator: inserted.rowCount === 0 };
  } catch (error) { await product.query('ROLLBACK'); throw error; }
}

export async function importPrices(client: pg.Client, input: unknown) {
  const prices = z.array(Price).min(1).max(100).parse(input);
  if (new Set(prices.map(p => p.id)).size !== prices.length) throw new Error('Duplicate price IDs');
  await client.query('BEGIN');
  try {
    for (const p of prices) await client.query(
      'INSERT INTO product.ai_prices(id,provider,model,component,micro_usd_per_million_units,effective_at,valid_until,source_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [p.id, p.provider, p.model, p.component, p.micro_usd_per_million_units, p.effective_at, p.valid_until, p.source_url],
    );
    await client.query('COMMIT'); return { inserted: prices.length };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

export const Retention = z.strictObject({ days: z.number().int().min(30).max(3650).default(30), limit: z.number().int().min(1).max(1000).default(100) });
export async function retainIdentityData(client: pg.Client, input: unknown) {
  const { limit } = Retention.parse(input);
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL statement_timeout = '5s'");
    const sessions = await client.query('WITH selected AS MATERIALIZED (SELECT id FROM auth.session WHERE "expiresAt" < now() ORDER BY "expiresAt",id LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM auth.session USING selected WHERE session.id=selected.id', [limit]);
    const verification = await client.query('WITH selected AS MATERIALIZED (SELECT id FROM auth.verification WHERE "expiresAt" < now() ORDER BY "expiresAt",id LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM auth.verification USING selected WHERE verification.id=selected.id', [limit]);
    await client.query('COMMIT'); return { sessions: sessions.rowCount, verification: verification.rowCount };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
export async function retainPersonalData(client: pg.Client, input: unknown) {
  const { days, limit } = Retention.parse(input);
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '2s'");
    await client.query("SET LOCAL statement_timeout = '5s'");
    // Each table slice is bounded. Conversation cascades intentionally remove its answers/citations/feedback.
    await client.query('SELECT pg_advisory_xact_lock(718443901)');
    // Materialize selections: a locking LIMIT inside IN can be rescanned by a nested-loop plan.
    const conversations = await client.query("WITH selected AS MATERIALIZED (SELECT id FROM product.conversations WHERE created_at < now()-$1*interval '1 day' ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED) DELETE FROM product.conversations USING selected WHERE conversations.id=selected.id", [days, limit]);
    const feedback = await client.query("WITH selected AS MATERIALIZED (SELECT id FROM product.feedback WHERE created_at < now()-$1*interval '1 day' ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED) DELETE FROM product.feedback USING selected WHERE feedback.id=selected.id", [days, limit]);
    const invitations = await client.query("WITH selected AS MATERIALIZED (SELECT id FROM product.invitations WHERE expires_at < now()-$1*interval '1 day' ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED) DELETE FROM product.invitations USING selected WHERE invitations.id=selected.id", [days, limit]);
    // Expired, unredeemed invitations no longer need the stored address (it is erased on redeem/revoke too).
    const addresses = await client.query("WITH selected AS MATERIALIZED (SELECT id FROM product.invitations WHERE email IS NOT NULL AND expires_at < now() ORDER BY expires_at,id LIMIT $1 FOR UPDATE SKIP LOCKED) UPDATE product.invitations SET email=NULL FROM selected WHERE invitations.id=selected.id", [limit]);
    // intent: retain recovery/dispatch fences while bounding terminal personal metadata.
    // status: implemented; next: operator schedules daily batches and reconciles exemptions.
    // A completed enqueue response is not a completed ingestion job, even before a paid stage.
    const idempotency = await client.query(`WITH selected AS MATERIALIZED (
      SELECT k.ctid FROM product.idempotency_keys k WHERE k.expires_at < now() AND k.state IN ('completed','failed')
      AND NOT EXISTS(SELECT 1 FROM product.ingestion_jobs j WHERE j.id=k.operation_id AND j.state<>'succeeded')
      AND NOT EXISTS(SELECT 1 FROM product.pipeline_stages p WHERE p.root_operation_id=k.operation_id)
      AND NOT EXISTS(SELECT 1 FROM product.ai_reservations r WHERE r.operation_id=k.operation_id)
      AND NOT EXISTS(SELECT 1 FROM product.ontology_jobs o WHERE o.id=k.operation_id AND o.state IN ('queued','running'))
      ORDER BY k.expires_at,k.operation_id LIMIT $1 FOR UPDATE OF k SKIP LOCKED)
      DELETE FROM product.idempotency_keys k USING selected WHERE k.ctid=selected.ctid`, [limit]);
    // Age both creation and replay expiry: the schema has no terminal-transition timestamp.
    // Root and stage IDs remain stable; no money or dispatch state is changed.
    const terminal = await client.query<{ operation_id: string }>(`SELECT k.operation_id FROM product.idempotency_keys k
      WHERE greatest(k.created_at,k.expires_at)<now()-interval '13 months' AND k.state IN ('completed','failed')
      AND NOT EXISTS(SELECT 1 FROM product.ingestion_jobs j WHERE j.id=k.operation_id AND j.state<>'succeeded')
      AND NOT EXISTS(SELECT 1 FROM product.ai_reservations r WHERE r.state IN ('reserved','dispatched','uncertain')
        AND (r.operation_id=k.operation_id OR r.operation_id IN (SELECT p.id FROM product.pipeline_stages p WHERE p.root_operation_id=k.operation_id)))
      AND (k.user_id<>('retained:'||k.operation_id::text) OR k.request_sha256<>repeat('0',64) OR k.response IS DISTINCT FROM '{}'::jsonb
        OR EXISTS(SELECT 1 FROM product.pipeline_stages p WHERE p.root_operation_id=k.operation_id AND (p.result IS NOT NULL OR p.input_sha256<>repeat('0',64))))
      ORDER BY greatest(k.created_at,k.expires_at),k.operation_id LIMIT $1 FOR UPDATE OF k SKIP LOCKED`, [limit]);
    const operations = terminal.rows.map(row => row.operation_id);
    // Stage slices have their own row limit; leave the root eligible until every stage is scrubbed.
    const stages = await client.query(`WITH selected AS MATERIALIZED (SELECT id FROM product.pipeline_stages WHERE root_operation_id=ANY($1::uuid[])
        AND (result IS NOT NULL OR input_sha256<>repeat('0',64)) ORDER BY created_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
      UPDATE product.pipeline_stages p SET result=NULL,input_sha256=repeat('0',64) FROM selected WHERE p.id=selected.id`, [operations, limit]);
    const pseudonymized = await client.query(`UPDATE product.idempotency_keys SET user_id='retained:'||operation_id::text,
      request_sha256=repeat('0',64),response='{}'::jsonb WHERE operation_id=ANY($1::uuid[])
      AND (user_id<>('retained:'||operation_id::text) OR request_sha256<>repeat('0',64) OR response IS DISTINCT FROM '{}'::jsonb)`, [operations]);
    const issuers = await client.query("WITH selected AS MATERIALIZED (SELECT p.ctid FROM product.memberships p WHERE p.user_id LIKE 'operator:%' AND NOT EXISTS(SELECT 1 FROM product.invitations i WHERE i.created_by=p.user_id) LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM product.memberships m USING selected WHERE m.ctid=selected.ctid", [limit]);
    // The public "request a space" form keeps a contact's name, address, role and message. Once a request is
    // decided for longer than the retention interval they are cleared (code review 16 Dec 2026), except for an
    // approved school that still has no admin: the operator may need the address to reissue its invitation.
    // The address keeps its domain (the table's check requires one at the claimed domain).
    const requests = await client.query(`WITH selected AS MATERIALIZED (SELECT r.id FROM product.institution_requests r
      WHERE r.status<>'pending' AND r.decided_at < now()-$1*interval '1 day' AND r.contact_name<>'(removed)'
      AND (r.status='rejected' OR EXISTS(SELECT 1 FROM product.memberships m WHERE m.institution_id=r.institution_id
        AND m.role='admin' AND m.revoked_at IS NULL AND m.user_id NOT LIKE 'operator:%'))
      ORDER BY r.decided_at,r.id LIMIT $2 FOR UPDATE OF r SKIP LOCKED)
      UPDATE product.institution_requests q SET contact_name='(removed)',contact_email='removed@'||q.email_domain,role_title=NULL,message=NULL
      FROM selected WHERE q.id=selected.id`, [days, limit]);
    await client.query('COMMIT');
    return { addresses: addresses.rowCount, conversations: conversations.rowCount, feedback: feedback.rowCount, invitations: invitations.rowCount, idempotency: idempotency.rowCount, issuers: issuers.rowCount,
      pseudonymized: pseudonymized.rowCount, requests: requests.rowCount, stages: stages.rowCount };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

export async function operator(argv: string[], env: NodeJS.ProcessEnv) {
  const [command, inputFile] = argv;
  if (!['bootstrap', 'prices', 'retention', 'grant-operator'].includes(command ?? '') || !inputFile || argv.length !== 2) throw new Error('Usage: operator bootstrap|prices|retention|grant-operator /private/input.json');
  if (env.NOTI_OPERATOR_ACK !== 'dedicated-noti-school') throw new Error('Dedicated operator acknowledgement required');
  const testOnly = env.NOTI_TEST_ACK === 'disposable-noti-school';
  if (command === 'prices' && env.NOTI_PRICING_ACK !== 'reviewed-dated-prices') throw new Error('Reviewed dated pricing acknowledgement required');
  // prices and grant-operator write tables the runtime role cannot (immutable prices, platform_operators).
  const client = command === 'prices' || command === 'grant-operator' ? await guardedDatabase(env.NOTI_MIGRATION_URL, 'migrator', testOnly)
    : await guardedRuntimeDatabase(env.DATABASE_URL, env.NOTI_MIGRATION_URL, 'api', testOnly);
  try {
    const input = JSON.parse(await readFile(inputFile, 'utf8')) as unknown;
    if (command === 'bootstrap') return await bootstrap(client, input, env.INTERNAL_AUTH_SECRET ?? '');
    if (command === 'prices') return await importPrices(client, input);
    if (command === 'grant-operator') {
      // Read-only identity lookup on the same database, with its own guard (as retention does).
      const productTarget = new URL(env.NOTI_MIGRATION_URL!), authTarget = new URL(env.AUTH_DATABASE_URL ?? '');
      if (productTarget.host !== authTarget.host || productTarget.pathname !== authTarget.pathname) throw new Error('Identity and product databases differ');
      const auth = await guardedRuntimeDatabase(env.AUTH_DATABASE_URL, env.NOTI_AUTH_MIGRATION_URL, 'auth', testOnly);
      try { return await grantOperator(auth, client, input); } finally { await auth.end(); }
    }
    // Validate both targets before any deletes. The two bounded transactions can be safely rerun.
    const productTarget = new URL(env.DATABASE_URL!);
    const authTarget = new URL(env.AUTH_DATABASE_URL!);
    if (productTarget.host !== authTarget.host || productTarget.pathname !== authTarget.pathname) throw new Error('Retention databases differ');
    const auth = await guardedRuntimeDatabase(env.AUTH_DATABASE_URL, env.NOTI_AUTH_MIGRATION_URL, 'auth', testOnly);
    try { return { product: await retainPersonalData(client, input), identity: await retainIdentityData(auth, input) }; }
    finally { await auth.end(); }
  } finally { await client.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { const result = await operator(process.argv.slice(2), process.env); console.log(JSON.stringify(result)); }
  catch { console.error('Operator action failed; inspect target, acknowledgements and private input. No token is logged.'); process.exitCode = 1; }
}
