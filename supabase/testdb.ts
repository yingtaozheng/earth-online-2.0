// A throwaway Postgres (PGlite) with a stand-in for Supabase's `auth` schema and roles, for testing migrations.
// `as()` runs a query the way PostgREST does for a signed-in player, the admin, the server function (service
// role) or a signed-out visitor.

import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const AUTH_STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (
    id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean default false,
    created_at timestamptz default now(), last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}'
  );
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;
`;

export type Caller = { user: string; admin?: boolean; anonymous?: boolean } | 'service' | 'anon';

export async function testDb(migrations: string[]) {
  const db = new PGlite();
  await db.exec(AUTH_STANDIN);
  const load = async () => {
    for (const file of migrations) await db.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8'));
  };

  async function as<T = Record<string, unknown>>(caller: Caller, query: string, params: unknown[] = []) {
    const claims =
      typeof caller === 'object'
        ? JSON.stringify({ sub: caller.user, role: 'authenticated', is_anonymous: Boolean(caller.anonymous), app_metadata: caller.admin ? { role: 'admin' } : {} })
        : caller === 'service'
          ? JSON.stringify({ role: 'service_role' })
          : '';
    const role = typeof caller === 'object' ? 'authenticated' : caller === 'service' ? 'service_role' : 'anon';
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
      await tx.exec(`set local role ${role}`);
      return (await tx.query<T>(query, params)).rows;
    });
  }

  /** `select public.fn($1, …)` as `caller`, returning the single value. */
  async function call(caller: Caller, fn: string, args: unknown[] = []) {
    const marks = args.map((_, i) => `$${i + 1}`).join(', ');
    const [row] = await as<{ r: unknown }>(caller, `select public.${fn}(${marks}) as r`, args);
    return row.r as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  return { db, load, as, call };
}
