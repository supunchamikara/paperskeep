import readingTime from "reading-time";
import { createPublicClient } from "@/utils/supabase/public";
import { slugifyTerm } from "@/lib/slug";
import { siteConfig } from "@/lib/site";

/**
 * Posts are stored in Supabase (table `public.posts`) and managed from the
 * /admin panel. This module provides PUBLIC reads (published posts only) for
 * the marketing site, sitemap, and RSS feed. Admin reads/writes live in
 * `app/admin/actions.ts` (they use the authenticated server client).
 */

export interface PostRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  content: string;
  cover_image: string;
  tags: string[];
  author: string | null;
  featured: boolean;
  published: boolean;
  /** Scheduled publishing: null = live now, a future timestamp = pending. */
  publish_at: string | null;
  date: string; // ISO date
  created_at: string;
  updated_at: string;
}

export interface PostMeta {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  coverImage: string;
  tags: string[];
  author?: string;
  featured: boolean;
  published: boolean;
  date: string;
  updatedAt: string; // ISO timestamp of the last edit
  readingTime: string; // e.g. "8 min read"
  formattedDate: string; // e.g. "Jul 18, 2026"
}

export interface Post extends PostMeta {
  content: string; // raw MDX body
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  });
}

/** Map a raw DB row → the app's Post shape (with derived fields). */
export function mapPost(row: PostRow): Post {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    category: row.category,
    content: row.content,
    coverImage: row.cover_image,
    tags: row.tags ?? [],
    author: row.author ?? undefined,
    featured: row.featured,
    published: row.published,
    date: row.date,
    updatedAt: row.updated_at ?? row.date,
    readingTime: readingTime(row.content || "").text,
    formattedDate: formatDate(row.date),
  };
}

const stripContent = ({ content, ...meta }: Post): PostMeta => meta;

/**
 * PostgREST filter for "live by now": `publish_at` unset, or already past.
 *
 * The anon RLS policy enforces exactly this in the database, so it is the
 * authority — but a policy lives in a SQL file someone has to remember to
 * re-run, and the cost of it being stale is a scheduled post going public
 * early. Repeating the rule here costs one `or()` per query and means the
 * site's own pages hold the line either way.
 */
const liveNow = () =>
  `publish_at.is.null,publish_at.lte.${new Date().toISOString()}`;

/** Postgres `undefined_column` — the schema migration hasn't been run. */
const UNDEFINED_COLUMN = "42703";

interface QueryResult<T> {
  data: T | null;
  error: { code?: string; message: string } | null;
}

/**
 * Run a query with the scheduling filter applied, and again without it if the
 * database has no `publish_at` column yet.
 *
 * Deploy order shouldn't be able to take the site down. Without this, shipping
 * the code before running supabase/schema.sql makes every public read fail —
 * which the callers below turn into an empty site, feeds and sitemap included.
 * The fallback costs one wasted round-trip in that window and behaves exactly
 * as the site did before scheduling existed.
 */
async function selectLive<T>(
  build: (live: boolean) => PromiseLike<QueryResult<T>>
): Promise<QueryResult<T>> {
  const result = await build(true);
  if (result.error?.code === UNDEFINED_COLUMN) {
    console.warn(
      "posts.publish_at is missing — run supabase/schema.sql to enable scheduled publishing."
    );
    return build(false);
  }
  return result;
}

/**
 * All published posts, most recently added first. `created_at` leads the sort
 * (not `date`) so a freshly added post always lands on top, even when it's
 * backdated — `date` is a date-only column and would otherwise bury it.
 * Posts scheduled for later are excluded until their time comes.
 * Returns [] if Supabase isn't ready.
 */
export async function getAllPosts(): Promise<PostMeta[]> {
  try {
    const supabase = createPublicClient();
    const { data, error } = await selectLive((live) => {
      const query = supabase.from("posts").select("*").eq("published", true);
      return (live ? query.or(liveNow()) : query)
        .order("created_at", { ascending: false })
        .order("date", { ascending: false });
    });

    if (error) {
      console.error("getAllPosts:", error.message);
      return [];
    }
    return (data as PostRow[]).map(mapPost).map(stripContent);
  } catch (e) {
    // Missing env vars or an unreachable DB must never crash the build/render.
    console.error("getAllPosts:", (e as Error).message);
    return [];
  }
}

/** A single published post by slug, or null. */
export async function getPostBySlug(slug: string): Promise<Post | null> {
  try {
    const supabase = createPublicClient();
    const { data, error } = await selectLive((live) => {
      const query = supabase
        .from("posts")
        .select("*")
        .eq("slug", slug)
        .eq("published", true);
      return (live ? query.or(liveNow()) : query).maybeSingle();
    });

    if (error || !data) return null;
    return mapPost(data as PostRow);
  } catch (e) {
    console.error("getPostBySlug:", (e as Error).message);
    return null;
  }
}

/** Slugs of published posts, for generateStaticParams. */
export async function getPostSlugs(): Promise<string[]> {
  try {
    const supabase = createPublicClient();
    const { data, error } = await selectLive<{ slug: string }[]>((live) => {
      const query = supabase.from("posts").select("slug").eq("published", true);
      return live ? query.or(liveNow()) : query;
    });

    if (error || !data) return [];
    return data.map((r) => r.slug as string);
  } catch (e) {
    console.error("getPostSlugs:", (e as Error).message);
    return [];
  }
}

/** The featured post (falls back to the newest). */
export async function getFeaturedPost(): Promise<PostMeta | null> {
  const posts = await getAllPosts();
  return posts.find((p) => p.featured) ?? posts[0] ?? null;
}

/**
 * Up to `limit` featured posts for the home hero row. Uses posts flagged
 * `featured` first, then fills with the newest others so the row is complete.
 */
export async function getFeaturedPosts(limit = 2): Promise<PostMeta[]> {
  const posts = await getAllPosts();
  const featured = posts.filter((p) => p.featured);
  if (featured.length >= limit) return featured.slice(0, limit);
  const fill = posts
    .filter((p) => !featured.some((f) => f.slug === p.slug))
    .slice(0, limit - featured.length);
  return [...featured, ...fill].slice(0, limit);
}

/**
 * The full pool of featured posts for the rotating hero. Returns every post
 * flagged `featured`, newest first; if fewer than 2 exist, fills with the
 * newest others so the hero always has at least two to show.
 */
export async function getFeaturedPool(): Promise<PostMeta[]> {
  const posts = await getAllPosts();
  const featured = posts.filter((p) => p.featured);
  if (featured.length >= 2) return featured;
  const fill = posts
    .filter((p) => !featured.some((f) => f.slug === p.slug))
    .slice(0, 2 - featured.length);
  return [...featured, ...fill];
}

/**
 * Related posts: same category first, then fill with the newest others.
 * Excludes the current post. Returns up to `limit`.
 */
export async function getRelatedPosts(
  slug: string,
  limit = 3
): Promise<PostMeta[]> {
  const all = await getAllPosts();
  const current = all.find((p) => p.slug === slug);
  if (!current) return all.slice(0, limit);

  const sameCategory = all.filter(
    (p) => p.slug !== slug && p.category === current.category
  );
  const others = all.filter(
    (p) => p.slug !== slug && p.category !== current.category
  );
  return [...sameCategory, ...others].slice(0, limit);
}

/**
 * Tally tag usage keyed by URL slug rather than by raw string.
 *
 * A tag is only ever addressable as its slug, so "AI Coding Agents" and "AI
 * coding agents" are one page — counting them separately listed the same URL
 * twice in the sitemap and split the tag's posts across two labels. Each slug
 * keeps the spelling used most often as its display label, ties broken
 * alphabetically so the choice is stable between builds.
 */
async function tagCountsBySlug(): Promise<{ label: string; count: number }[]> {
  const posts = await getAllPosts();
  const bySlug = new Map<
    string,
    { count: number; labels: Map<string, number> }
  >();

  posts.forEach((post) =>
    post.tags.forEach((tag) => {
      const slug = slugifyTerm(tag);
      if (!slug) return; // a tag of only punctuation has no page to link to
      const entry = bySlug.get(slug) ?? { count: 0, labels: new Map() };
      entry.count += 1;
      entry.labels.set(tag, (entry.labels.get(tag) ?? 0) + 1);
      bySlug.set(slug, entry);
    })
  );

  return Array.from(bySlug.values()).map(({ count, labels }) => ({
    count,
    label: Array.from(labels.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )[0][0],
  }));
}

/** Unique tag list across all published posts, sorted alphabetically. */
export async function getAllTags(): Promise<string[]> {
  const tags = await tagCountsBySlug();
  return tags.map((t) => t.label).sort((a, b) => a.localeCompare(b));
}

/** The most-used tags first (for the sidebar cloud), capped to `limit`. */
export async function getPopularTags(limit = 18): Promise<string[]> {
  const tags = await tagCountsBySlug();
  return tags
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((t) => t.label);
}

/**
 * The categories that actually have something published in them, in the order
 * `siteConfig.categories` declares. An empty category's page is noindexed and
 * kept out of the sitemap, so linking to it only hands crawlers a dead end and
 * readers an empty grid — the browse row uses this to skip them. A category
 * reappears on its own the moment a post lands in it.
 */
export async function getUsedCategories(): Promise<string[]> {
  const posts = await getAllPosts();
  const used = new Set(posts.map((p) => p.category));
  return siteConfig.categories.filter((c) => used.has(c));
}

/** Published posts in a category (exact match), newest first. */
export async function getPostsByCategory(
  category: string
): Promise<PostMeta[]> {
  const posts = await getAllPosts();
  return posts.filter((p) => p.category === category);
}

/**
 * Published posts carrying a tag, newest first. Matched on slug, not on the
 * exact string: /tag/software-engineering has to gather every post whose tag
 * spells to that slug, or the posts using the other casing are stranded on a
 * page nothing links to.
 */
export async function getPostsByTag(tag: string): Promise<PostMeta[]> {
  const posts = await getAllPosts();
  const slug = slugifyTerm(tag);
  return posts.filter((p) => p.tags.some((t) => slugifyTerm(t) === slug));
}
