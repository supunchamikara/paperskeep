"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sql } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-session";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  checkCredentials,
  createSessionToken,
} from "@/lib/auth";
import type { PostRow } from "@/lib/posts";
import { siteConfig } from "@/lib/site";
import { slugifyTerm } from "@/lib/slug";
import {
  MAX_SCHEDULE_MONTHS,
  SCHEDULE_GRACE_MS,
  maxScheduleDate,
} from "@/lib/schedule";

export interface ActionResult {
  error?: string;
}

/**
 * Turn a write failure into something the admin can act on. `publish_at` is the
 * one column this app can be deployed without (it arrived with scheduling), and
 * "column posts.publish_at does not exist" doesn't tell anyone what to do.
 */
function saveError(error: { code?: string; message: string }): string {
  if (error.code === "23505") return "A post with that slug already exists.";
  return error.message;
}

const CATEGORIES: readonly string[] = siteConfig.categories;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Resolve the form's publishing choice into the two columns that carry it.
 *
 * - publish  → live as soon as it saves
 * - schedule → published, held back by `publish_at` until that instant
 * - draft    → not published, and any pending schedule is dropped
 *
 * The client sends `publishAt` as a UTC ISO string (it converts the picker's
 * local wall-clock time itself), so nothing here has to guess a time zone.
 */
function parseSchedule(formData: FormData):
  | { error: string }
  | { published: boolean; publish_at: string | null } {
  const visibility = String(formData.get("visibility") ?? "publish");

  if (visibility === "draft") return { published: false, publish_at: null };
  if (visibility !== "schedule") return { published: true, publish_at: null };

  const raw = String(formData.get("publishAt") ?? "").trim();
  const when = new Date(raw);
  if (!raw || Number.isNaN(when.getTime()))
    return { error: "Pick the date and time this post should go live." };

  const now = Date.now();
  if (when.getTime() < now - SCHEDULE_GRACE_MS)
    return {
      error: "That publish time has already passed — pick a future one.",
    };
  if (when.getTime() > maxScheduleDate(new Date(now)).getTime())
    return {
      error: `Posts can be scheduled up to ${MAX_SCHEDULE_MONTHS} month ahead.`,
    };

  return { published: true, publish_at: when.toISOString() };
}

/** Parse + validate the shared post form. */
function parseForm(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  let slug = String(formData.get("slug") ?? "").trim();
  const excerpt = String(formData.get("excerpt") ?? "").trim();
  const category = String(formData.get("category") ?? "Technology").trim();
  const content = String(formData.get("content") ?? "");
  const coverImage = String(formData.get("coverImage") ?? "").trim();
  const author = String(formData.get("author") ?? "").trim();
  const date = String(formData.get("date") ?? "").trim();
  const tags = String(formData.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const featured = formData.get("featured") === "on";

  if (!title) return { error: "Title is required." as const };
  if (!slug) slug = slugify(title);
  if (!CATEGORIES.includes(category))
    return { error: "Invalid category." as const };

  const schedule = parseSchedule(formData);
  if ("error" in schedule) return { error: schedule.error };

  return {
    values: {
      title,
      slug: slugify(slug),
      excerpt,
      category,
      content,
      cover_image: coverImage,
      author: author || null,
      date: date || new Date().toISOString().slice(0, 10),
      tags,
      featured,
      published: schedule.published,
      publish_at: schedule.publish_at,
    },
  };
}

/** The surfaces a single post appears on, beyond the site-wide lists. */
interface PostSurfaces {
  slug?: string | null;
  category?: string | null;
  tags?: string[] | null;
}

/**
 * Revalidate every public surface that lists or shows posts, so a publish is
 * live everywhere — page, feeds, sitemap, LLM map, search — without waiting on
 * ISR. Pass the post as it is now and, on an edit, as it was before: a changed
 * slug, category or tag leaves the old page stale otherwise.
 */
function revalidatePublic(...posts: (PostSurfaces | null | undefined)[]) {
  // Site-wide surfaces: each is built from the full post list, so any
  // create/edit/delete can change it.
  revalidatePath("/");
  revalidatePath("/articles");
  revalidatePath("/sitemap.xml");
  revalidatePath("/rss.xml");
  revalidatePath("/llms.txt");
  revalidatePath("/api/search");
  revalidatePath("/admin");

  // Per-post surfaces. Deduped: an edit usually passes the same values twice.
  const paths = new Set<string>();
  for (const post of posts) {
    if (!post) continue;
    if (post.slug) paths.add(`/articles/${post.slug}`);
    if (post.category) paths.add(`/category/${slugifyTerm(post.category)}`);
    for (const tag of post.tags ?? []) paths.add(`/tag/${slugifyTerm(tag)}`);
  }
  paths.forEach((path) => revalidatePath(path));
}

export async function createPost(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  await requireAdmin();
  const v = parsed.values;
  try {
    await sql`insert into posts (title, slug, excerpt, category, content, cover_image, author, date, tags, featured, published, publish_at)
      values (${v.title}, ${v.slug}, ${v.excerpt}, ${v.category}, ${v.content}, ${v.cover_image}, ${v.author}, ${v.date}, ${v.tags}, ${v.featured}, ${v.published}, ${v.publish_at})`;
  } catch (e) {
    return { error: saveError(e as { code?: string; message: string }) };
  }

  revalidatePublic(parsed.values);
  redirect("/admin");
}

export async function updatePost(
  id: string,
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const parsed = parseForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  await requireAdmin();
  // Read the pre-edit values first: if the slug, category or tags changed,
  // the pages they used to live on need purging too.
  const [before] = await sql`select slug, category, tags from posts where id = ${id}`;

  const v = parsed.values;
  try {
    await sql`update posts set title = ${v.title}, slug = ${v.slug}, excerpt = ${v.excerpt},
      category = ${v.category}, content = ${v.content}, cover_image = ${v.cover_image},
      author = ${v.author}, date = ${v.date}, tags = ${v.tags}, featured = ${v.featured},
      published = ${v.published}, publish_at = ${v.publish_at}
      where id = ${id}`;
  } catch (e) {
    return { error: saveError(e as { code?: string; message: string }) };
  }

  revalidatePublic(parsed.values, before as PostSurfaces | undefined);
  redirect("/admin");
}

export async function deletePost(id: string) {
  await requireAdmin();
  const [data] = await sql`delete from posts where id = ${id} returning slug, category, tags`;
  revalidatePublic(data as PostSurfaces | undefined);
}

/**
 * Quick publish/unpublish toggle from the dashboard. Either way the pending
 * schedule is cleared: "Publish now" means now, and an unpublished post that
 * kept its timer would quietly republish itself later.
 */
export async function togglePublish(id: string, published: boolean) {
  await requireAdmin();
  const [data] = await sql`update posts set published = ${published}, publish_at = null
    where id = ${id} returning slug, category, tags`;
  revalidatePublic(data as PostSurfaces | undefined);
}

/** Quick feature/unfeature toggle from the dashboard. */
export async function toggleFeatured(id: string, featured: boolean) {
  await requireAdmin();
  const [data] = await sql`update posts set featured = ${featured}
    where id = ${id} returning slug, category, tags`;
  revalidatePublic(data as PostSurfaces | undefined);
}

export async function signIn(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!(await checkCredentials(email, password))) {
    // ponytail: fixed delay instead of a rate limiter; add one if brute force shows up in logs.
    await new Promise((r) => setTimeout(r, 1000));
    return { error: "Invalid email or password." };
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  const dest = String(formData.get("redirectedFrom") ?? "");
  // Only same-site admin paths, so the param can't bounce the user elsewhere.
  redirect(dest.startsWith("/admin") ? dest : "/admin");
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/admin/login");
}

export interface AdminPostsPage {
  posts: PostRow[];
  total: number;
  publishedTotal: number;
  scheduledTotal: number;
}

/**
 * Admin-only, paginated fetch of posts (drafts included), newest first.
 * Returns the requested page plus the header counts. "Published" here means
 * live *now*, so a scheduled post is counted once, under `scheduledTotal`.
 */
export async function getAdminPosts(
  page = 1,
  perPage = 15
): Promise<AdminPostsPage> {
  await requireAdmin();
  const offset = Math.max(0, (page - 1) * perPage);
  try {
    const [posts, [counts]] = await Promise.all([
      // Match the public ordering (lib/posts.ts): newest-added first.
      sql`select * from posts order by created_at desc, date desc limit ${perPage} offset ${offset}`,
      sql`select count(*)::int as total,
            count(*) filter (where published)::int as published,
            count(*) filter (where published and publish_at > now())::int as scheduled
          from posts`,
    ]);
    // "Published" here means live now, so a scheduled post counts once, under scheduled.
    return {
      posts: posts as PostRow[],
      total: counts.total,
      publishedTotal: Math.max(0, counts.published - counts.scheduled),
      scheduledTotal: counts.scheduled,
    };
  } catch (e) {
    console.error("getAdminPosts:", (e as Error).message);
    return { posts: [], total: 0, publishedTotal: 0, scheduledTotal: 0 };
  }
}

export async function getAdminPost(id: string): Promise<PostRow | null> {
  await requireAdmin();
  const [row] = await sql`select * from posts where id = ${id}`;
  return (row as PostRow) ?? null;
}

// ---- Analytics / statistics ------------------------------------------

export interface PageStat {
  path: string;
  views: number;
  isPost: boolean;
  title: string | null;
  slug: string | null;
}

export interface Stats {
  totalViews: number;
  articleViews: number;
  pagesTracked: number;
  pages: PageStat[];
}

/**
 * Reads the per-page view counters (public.page_stats), joined to post titles.
 * One row per page — ordered most-viewed first.
 */
export async function getStats(): Promise<Stats> {
  await requireAdmin();
  let rows: Record<string, any>[];
  try {
    rows = await sql`select s.path, s.views, s.post_id, p.title, p.slug
      from page_stats s left join posts p on p.id = s.post_id
      order by s.views desc`;
  } catch (e) {
    console.error("getStats:", (e as Error).message);
    return { totalViews: 0, articleViews: 0, pagesTracked: 0, pages: [] };
  }

  const pages: PageStat[] = rows.map((row) => ({
    path: row.path,
    views: Number(row.views) || 0,
    isPost: Boolean(row.post_id),
    title: row.title ?? null,
    slug: row.slug ?? null,
  }));

  return {
    totalViews: pages.reduce((sum, p) => sum + p.views, 0),
    articleViews: pages.filter((p) => p.isPost).reduce((s, p) => s + p.views, 0),
    pagesTracked: pages.length,
    pages,
  };
}

// ---- Subscribers & contact messages ----------------------------------

export interface Subscriber {
  id: string;
  email: string;
  name: string | null;
  created_at: string;
}

export interface ContactMessage {
  id: string;
  name: string | null;
  email: string;
  message: string;
  created_at: string;
}

export async function getSubscribers(): Promise<Subscriber[]> {
  await requireAdmin();
  return (await sql`select id, email, name, created_at from subscribers
    order by created_at desc`) as Subscriber[];
}

export async function getMessages(): Promise<ContactMessage[]> {
  await requireAdmin();
  return (await sql`select id, name, email, message, created_at from contact_messages
    order by created_at desc`) as ContactMessage[];
}

export async function deleteSubscriber(id: string) {
  await requireAdmin();
  await sql`delete from subscribers where id = ${id}`;
  revalidatePath("/admin/subscribers");
}

export async function deleteMessage(id: string) {
  await requireAdmin();
  await sql`delete from contact_messages where id = ${id}`;
  revalidatePath("/admin/subscribers");
}
