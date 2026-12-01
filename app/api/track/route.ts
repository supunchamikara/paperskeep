import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

/**
 * Records a single page view by incrementing that page's counter
 * (one upsert on page_stats). Called by the client <Analytics /> beacon on
 * every public navigation. One row per page — no per-view bulk records.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const b = (body ?? {}) as Record<string, unknown>;
  const path = typeof b.path === "string" ? b.path.slice(0, 300) : null;
  if (!path) return NextResponse.json({ ok: false }, { status: 400 });

  const slug = typeof b.slug === "string" ? b.slug.slice(0, 200) : null;

  try {
    // The visitor only chooses which counter goes up by one, never its value.
    await sql`insert into page_stats (path, post_id, views, updated_at)
      values (${path}, (select id from posts where slug = ${slug}), 1, now())
      on conflict (path) do update
        set views = page_stats.views + 1,
            post_id = coalesce(excluded.post_id, page_stats.post_id),
            updated_at = now()`;
  } catch (e) {
    // Non-fatal: analytics must never break navigation or the build.
    console.error("track:", (e as Error).message);
    return NextResponse.json({ ok: false }, { status: 200 });
  }
  return NextResponse.json({ ok: true });
}
