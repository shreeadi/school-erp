// Prepares a managed Postgres (one owner login, as on Render) for School ERP.
// Mirrors infra/postgres/init/01-roles.sql: extensions plus the restricted erp_app
// runtime role (NOBYPASSRLS). Prints the DATABASE_URL the API should use on stdout;
// all logging goes to stderr. If the host refuses CREATE ROLE, the API falls back to
// the owner login: every tenant table uses FORCE ROW LEVEL SECURITY, so RLS still applies.
import { createRequire } from 'node:module';

const require = createRequire(new URL('./api/package.json', import.meta.url));
const pg = require('pg');
const log = (...a) => console.error('[bootstrap]', ...a);

const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) { log('MIGRATION_DATABASE_URL is not set'); process.exit(1); }
const appPassword = process.env.APP_DB_PASSWORD;

const client = new pg.Client({ connectionString: ownerUrl });
await client.connect();
const q = (sql, params) => client.query(sql, params);

for (const ext of ['vector', 'pgcrypto']) {
  try { await q(`CREATE EXTENSION IF NOT EXISTS ${ext}`); }
  catch (e) { log(`extension ${ext}: ${e.message}`); }
}

const { rows: [me] } = await q('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
let runtimeUrl = ownerUrl;

if (appPassword) {
  try {
    const { rowCount } = await q("SELECT 1 FROM pg_roles WHERE rolname = 'erp_app'");
    const lit = (await q('SELECT quote_literal($1) AS l', [appPassword])).rows[0].l;
    if (!rowCount) {
      await q(`CREATE ROLE erp_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${lit}`);
      log('created role erp_app');
    } else {
      await q(`ALTER ROLE erp_app PASSWORD ${lit}`);
    }
    const db = (await q('SELECT quote_ident(current_database()) AS d')).rows[0].d;
    await q(`GRANT CONNECT ON DATABASE ${db} TO erp_app`);
    await q('GRANT USAGE ON SCHEMA public TO erp_app');
    await q('ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_app');
    await q('ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO erp_app');
    await q('ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO erp_app');
    // Tables from earlier boots (default privileges only cover new objects).
    await q('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app');
    await q('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app');
    await q('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO erp_app');
    const u = new URL(ownerUrl);
    u.username = 'erp_app';
    u.password = appPassword;
    runtimeUrl = u.toString();
  } catch (e) {
    log(`could not set up erp_app (${e.message}); the API will use the owner login`);
  }
}

if (runtimeUrl === ownerUrl && (me.rolsuper || me.rolbypassrls)) {
  log('WARNING: the owner login bypasses Row-Level Security; tenant isolation is not enforced');
}

await client.end();
process.stdout.write(runtimeUrl);
