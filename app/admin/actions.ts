"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/utils/supabase/server";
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
  if (error.code === "42703" && error.message.includes("publish_at"))
    return "Scheduling needs a database update: run supabase/schema.sql in the Supabase SQL editor, then save again.";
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

/** The columns revalidatePublic needs — select these on mutations. */
const SURFACE_COLUMNS = "slug, category, tags";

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

  const supabase = createClient(await cookies());
  const { error } = await supabase.from("posts").insert(parsed.values);

  if (error) return { error: saveError(error) };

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

  const supabase = createClient(await cookies());
  // Read the pre-edit values first: if the slug, category or tags changed,
  // the pages they used to live on need purging too.
  const { data: before } = await supabase
    .from("posts")
    .select(SURFACE_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase
    .from("posts")
    .update(parsed.values)
    .eq("id", id);

  if (error) return { error: saveError(error) };

  revalidatePublic(parsed.values, before as PostSurfaces | null);
  redirect("/admin");
}

export async function deletePost(id: string) {
  const supabase = createClient(await cookies());
  const { data } = await supabase
    .from("posts")
    .select(SURFACE_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  await supabase.from("posts").delete().eq("id", id);
  revalidatePublic(data as PostSurfaces | null);
}

/**
 * Quick publish/unpublish toggle from the dashboard. Either way the pending
 * schedule is cleared: "Publish now" means now, and an unpublished post that
 * kept its timer would quietly republish itself later.
 */
export async function togglePublish(id: string, published: boolean) {
  const supabase = createClient(await cookies());
  const { data } = await supabase
    .from("posts")
    .update({ published, publish_at: null })
    .eq("id", id)
    .select(SURFACE_COLUMNS)
    .maybeSingle();
  revalidatePublic(data as PostSurfaces | null);
}

/** Quick feature/unfeature toggle from the dashboard. */
export async function toggleFeatured(id: string, featured: boolean) {
  const supabase = createClient(await cookies());
  const { data } = await supabase
    .from("posts")
    .update({ featured })
    .eq("id", id)
    .select(SURFACE_COLUMNS)
    .maybeSingle();
  revalidatePublic(data as PostSurfaces | null);
}

export async function signOut() {
  const supabase = createClient(await cookies());
  await supabase.auth.signOut();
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
  const supabase = createClient(await cookies());
  const from = Math.max(0, (page - 1) * perPage);
  const to = from + perPage - 1;
  const [pageRes, publishedRes, scheduledRes] = await Promise.all([
    supabase
      .from("posts")
      .select("*", { count: "exact" })
      // Match the public ordering (lib/posts.ts): newest-added first.
      .order("created_at", { ascending: false })
      .order("date", { ascending: false })
      .range(from, to),
    // Everything flagged published — scheduled posts included, since they
    // carry the flag too. Split apart below.
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("published", true),
    supabase
      .from("posts")
      .select("id", { count: "exact", head: true })
      .eq("published", true)
      .gt("publish_at", new Date().toISOString()),
  ]);

  if (pageRes.error)
    return { posts: [], total: 0, publishedTotal: 0, scheduledTotal: 0 };

  // Deriving "live now" by subtraction keeps the header honest even before
  // supabase/schema.sql has been re-run: the scheduled query is the only one
  // naming publish_at, so it simply counts 0 and the split collapses to the
  // pre-scheduling numbers.
  const scheduledTotal = scheduledRes.count ?? 0;
  return {
    posts: (pageRes.data as PostRow[]) ?? [],
    total: pageRes.count ?? 0,
    publishedTotal: Math.max(0, (publishedRes.count ?? 0) - scheduledTotal),
    scheduledTotal,
  };
}

export async function getAdminPost(id: string): Promise<PostRow | null> {
  const supabase = createClient(await cookies());
  const { data } = await supabase
    .from("posts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as PostRow) ?? null;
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
  const supabase = createClient(await cookies());

  const { data, error } = await supabase
    .from("page_stats")
    .select("path, views, post_id, posts(title, slug)")
    .order("views", { ascending: false });

  if (error || !data) {
    return { totalViews: 0, articleViews: 0, pagesTracked: 0, pages: [] };
  }

  const pages: PageStat[] = data.map((row) => {
    // The embedded post is a to-one relation; normalize array/object shapes.
    const rel = (row as { posts?: unknown }).posts;
    const post = (Array.isArray(rel) ? rel[0] : rel) as
      | { title?: string; slug?: string }
      | null
      | undefined;
    return {
      path: row.path as string,
      views: Number(row.views) || 0,
      isPost: Boolean((row as { post_id?: string }).post_id),
      title: post?.title ?? null,
      slug: post?.slug ?? null,
    };
  });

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
  const supabase = createClient(await cookies());
  const { data, error } = await supabase
    .from("subscribers")
    .select("id, email, name, created_at")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as Subscriber[];
}

export async function getMessages(): Promise<ContactMessage[]> {
  const supabase = createClient(await cookies());
  const { data, error } = await supabase
    .from("contact_messages")
    .select("id, name, email, message, created_at")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data as ContactMessage[];
}

export async function deleteSubscriber(id: string) {
  const supabase = createClient(await cookies());
  await supabase.from("subscribers").delete().eq("id", id);
  revalidatePath("/admin/subscribers");
}

export async function deleteMessage(id: string) {
  const supabase = createClient(await cookies());
  await supabase.from("contact_messages").delete().eq("id", id);
  revalidatePath("/admin/subscribers");
}
