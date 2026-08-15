/**
 * Scheduled publishing — the one place the rules live, so the admin form, the
 * server action and the dashboard can't drift apart on them.
 *
 * A post is *scheduled* when it is marked published AND carries a `publish_at`
 * in the future. Visibility is enforced in the database: the anon RLS policy on
 * `public.posts` requires `publish_at is null or publish_at <= now()`, so a
 * scheduled post becomes readable on its own clock — no cron job, no rebuild,
 * nothing to keep running. Public pages are ISR'd at 60s (see `revalidate` in
 * app/page.tsx and friends), so it surfaces within about a minute of its time.
 */

export type Visibility = "publish" | "schedule" | "draft";

/** How far ahead a post may be scheduled. */
export const MAX_SCHEDULE_MONTHS = 1;

/**
 * Slack on the "must be in the future" check. The admin picks a time, then
 * spends a while writing, and the chosen minute can tick past before they hit
 * save. Publishing a few seconds "late" is what they asked for anyway; failing
 * the save is not.
 */
export const SCHEDULE_GRACE_MS = 60_000;

/** The latest instant a post may be scheduled for, counted from `from`. */
export function maxScheduleDate(from: Date = new Date()): Date {
  const max = new Date(from);
  const day = max.getDate();
  max.setMonth(max.getMonth() + MAX_SCHEDULE_MONTHS);
  // setMonth overflows into the next month when the target is shorter
  // (Jan 31 + 1 month → Mar 3); setDate(0) rolls back to the last day of the
  // month we actually meant.
  if (max.getDate() !== day) max.setDate(0);
  return max;
}

/** The fields scheduling cares about — both PostRow and a raw insert fit. */
export interface Schedulable {
  published: boolean;
  publish_at?: string | null;
}

/** True while a published post is still waiting for its publish time. */
export function isScheduled(
  post: Schedulable,
  now: Date = new Date()
): boolean {
  return Boolean(
    post.published && post.publish_at && new Date(post.publish_at) > now
  );
}

/**
 * Which option the post form should start on. Computed on the server and
 * passed to the form as a prop: it depends on the current time, so deriving it
 * inside the client component would risk a hydration mismatch.
 */
export function visibilityOf(
  post?: Schedulable,
  now: Date = new Date()
): Visibility {
  if (!post) return "publish";
  if (!post.published) return "draft";
  return isScheduled(post, now) ? "schedule" : "publish";
}

/**
 * A Date → the `YYYY-MM-DDTHH:mm` string a `datetime-local` input expects.
 * Reads the date in the *local* zone, so this is browser-only: calling it
 * during SSR would format in the server's zone and mismatch on hydration.
 */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}
