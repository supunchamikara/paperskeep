/**
 * One-off: create the schema on Neon and copy the Supabase export into it.
 *   node --env-file=.env.local scripts/db-migrate-from-supabase.mjs <dump.json>
 *
 * The dump is { posts, subscribers, contact_messages, page_stats, ev_stations },
 * each an array of rows. Rows keep their ids; re-running skips existing rows.
 */
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const dumpPath = process.argv[2];
if (!dumpPath || !process.env.DATABASE_URL) {
  console.error("Usage: node --env-file=.env.local scripts/db-migrate-from-supabase.mjs <dump.json>  (needs DATABASE_URL)");
  process.exit(1);
}
const sql = neon(process.env.DATABASE_URL);
const dump = JSON.parse(readFileSync(dumpPath, "utf8"));

// Schema: run each statement (the HTTP driver takes one per call). Split on
// semicolons outside $$-quoted function bodies, after dropping comment lines.
const schema = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8")
  .replace(/--.*$/gm, ""); // the schema has no "--" inside strings
const statements = [];
let current = "";
let inBody = false;
for (const part of schema.split(/(\$\$|;)/)) {
  if (part === "$$") inBody = !inBody;
  if (part === ";" && !inBody) {
    if (current.trim()) statements.push(current.trim());
    current = "";
  } else current += part;
}
for (const stmt of statements) await sql.query(stmt);
console.log(`✓ schema: ${statements.length} statements`);

// Parents before children: page_stats.post_id references posts.
for (const table of ["posts", "subscribers", "contact_messages", "ev_stations", "page_stats"]) {
  const rows = dump[table] ?? [];
  if (rows.length) {
    await sql.query(
      `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)
       on conflict do nothing`,
      [JSON.stringify(rows)]
    );
  }
  const [{ n }] = await sql.query(`select count(*)::int as n from ${table}`);
  console.log(`✓ ${table}: ${rows.length} in dump, ${n} in Neon`);
  if (n < rows.length) process.exitCode = 1;
}
