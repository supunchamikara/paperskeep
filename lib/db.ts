import { neon, types, type NeonQueryFunction } from "@neondatabase/serverless";

/**
 * Postgres (Neon, provisioned through the Vercel Marketplace) over HTTP.
 * Server-only: DATABASE_URL is a secret and must never reach the browser.
 *
 * Lazy so a missing env var throws at query time — inside the callers'
 * try/catch — instead of at import time, which would fail the whole build.
 */
let client: NeonQueryFunction<false, false> | null = null;

/**
 * Return dates as strings, the shape the app was written against (Supabase's
 * REST API sent JSON strings): `date` stays "YYYY-MM-DD", timestamps become ISO.
 * Set globally because the driver ignores a per-client `types` option over HTTP.
 */
const DATE = 1082;
const TIMESTAMP = 1114;
const TIMESTAMPTZ = 1184;
types.setTypeParser(DATE, (v: string) => v);
for (const oid of [TIMESTAMP, TIMESTAMPTZ]) {
  const parse = types.getTypeParser(oid) as (v: string) => Date;
  types.setTypeParser(oid, (v: string) => parse(v).toISOString());
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]) {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    client = neon(url);
  }
  return client(strings, ...values) as Promise<Record<string, any>[]>;
}
