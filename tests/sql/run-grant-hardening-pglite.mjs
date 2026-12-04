// Disposable PGlite only. Does not connect to prod or staging.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.SKIBIDI_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const schema = 'tests/sql/grant-hardening-schema.sql';
const migration = 'supabase/migrations/20261204132314_harden_effective_grants_rls.sql';
const checks = 'tests/sql/grant-hardening.sql';

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

async function execFile(db, rel) {
  try {
    const res = await db.exec(read(rel));
    const last = res.at(-1)?.rows?.[0];
    console.log('OK', rel, last ? JSON.stringify(last) : '');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log('FAIL', rel, message);
    process.exit(1);
  }
}

async function runCase(label, beforeMigration) {
  console.log('==', label);
  const db = new PGlite();
  await execFile(db, schema);
  if (beforeMigration) await beforeMigration(db);
  await execFile(db, migration);
  await execFile(db, migration);
  await execFile(db, checks);
}

await runCase('staging-like (loose policies, view, is_admin uuid, profiles select only)');

await runCase('prod-like (no loose policies, profiles select+delete kept)', async (db) => {
  await db.exec(`
    DROP POLICY IF EXISTS "Anyone can view products" ON public.products;
    DROP POLICY IF EXISTS "Admins can insert products" ON public.products;
    DROP POLICY IF EXISTS "Admins can update products" ON public.products;
    DROP POLICY IF EXISTS "Admins can delete products" ON public.products;
    DROP POLICY IF EXISTS "Anyone can view categories" ON public.categories;
    DROP POLICY IF EXISTS "Admins can insert categories" ON public.categories;
    DROP POLICY IF EXISTS "Admins can manage fiscal audit log" ON public.fiscal_audit_log;
    DROP POLICY IF EXISTS "Admins can manage retry queue" ON public.fiscal_retry_queue;
    DROP VIEW public.current_user_context;
    DROP FUNCTION public.is_admin(uuid);
    GRANT SELECT, DELETE ON public.profiles TO anon, authenticated;
  `);
});

const prodDb = new PGlite();
await execFile(prodDb, schema);
await prodDb.exec(`GRANT DELETE ON public.profiles TO anon, authenticated;`);
await execFile(prodDb, migration);
const kept = await prodDb.query(`
  SELECT has_table_privilege('anon', 'public.profiles', 'DELETE') AS anon_delete,
         has_table_privilege('authenticated', 'public.profiles', 'DELETE') AS auth_delete,
         has_table_privilege('authenticated', 'public.profiles', 'INSERT') AS auth_insert
`);
const row = kept.rows[0];
if (!row.anon_delete || !row.auth_delete || row.auth_insert) {
  console.log('FAIL prod profile grants widened or delete dropped', JSON.stringify(row));
  process.exit(1);
}
console.log('OK prod profile select+delete preserved without insert');
console.log('ALL PASS');
