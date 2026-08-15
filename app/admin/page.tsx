import type { Metadata } from "next";
import Link from "next/link";
import { getAdminPosts } from "./actions";
import { paginationRange } from "@/lib/pagination";
import { isScheduled } from "@/lib/schedule";
import LocalDateTime from "@/components/admin/LocalDateTime";
import PostRowActions from "@/components/admin/PostRowActions";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  });
}

const PER_PAGE = 15;

export default async function AdminDashboard({
  searchParams,
}: {
  searchParams: { page?: string };
}) {
  const page = Math.max(1, parseInt(searchParams.page ?? "1", 10) || 1);
  const { posts, total, publishedTotal, scheduledTotal } = await getAdminPosts(
    page,
    PER_PAGE
  );
  const pageCount = Math.max(1, Math.ceil(total / PER_PAGE));
  const drafts = total - publishedTotal - scheduledTotal;

  return (
    <div className="mx-auto max-w-container px-5 py-10 sm:px-8 lg:px-12">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-[30px] font-extrabold tracking-[-0.02em] text-text">
            Posts
          </h1>
          <p className="mt-1 font-body text-[15px] text-muted">
            {total} total · {publishedTotal} published
            {scheduledTotal > 0 && <> · {scheduledTotal} scheduled</>} ·{" "}
            {drafts} draft{drafts === 1 ? "" : "s"}
          </p>
        </div>
        <Link
          href="/admin/new"
          className="rounded-[6px] bg-accent px-5 py-2.5 font-heading text-[14px] font-semibold text-white transition-colors hover:bg-accent-strong"
        >
          + New Post
        </Link>
      </div>

      {total === 0 ? (
        <div className="rounded-block border border-border bg-surface p-12 text-center shadow-token">
          <p className="mb-4 font-body text-[16px] text-muted">
            No posts yet. Run <code className="rounded bg-pill px-1.5 py-0.5">npm run db:seed</code>{" "}
            to import the samples, or create your first post.
          </p>
          <Link
            href="/admin/new"
            className="inline-block rounded-[6px] bg-navy px-6 py-3 font-heading text-[14px] font-semibold text-white"
          >
            Create a post
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-block border border-border bg-surface shadow-token">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border font-heading text-[12px] uppercase tracking-[0.04em] text-muted">
                  <th className="px-5 py-3.5 font-semibold">Title</th>
                  <th className="px-5 py-3.5 font-semibold">Category</th>
                  <th className="px-5 py-3.5 font-semibold">Date</th>
                  <th className="px-5 py-3.5 font-semibold">Status</th>
                  <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {posts.map((post) => {
                  const scheduled = isScheduled(post);
                  return (
                  <tr
                    key={post.id}
                    className="border-b border-border last:border-0"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <span className="font-heading text-[15px] font-semibold text-text">
                          {post.title}
                        </span>
                        {post.featured && (
                          <span className="rounded-pill bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-2 py-0.5 font-heading text-[10px] font-bold uppercase text-accent">
                            Featured
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-body text-[12.5px] text-muted">
                        /articles/{post.slug}
                      </div>
                    </td>
                    <td className="px-5 py-4 font-heading text-[13px] text-muted">
                      {post.category}
                    </td>
                    <td className="px-5 py-4 font-heading text-[13px] text-muted">
                      {formatDate(post.date)}
                    </td>
                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex items-center gap-1.5 font-heading text-[12.5px] font-semibold ${
                          scheduled
                            ? "text-amber-600 dark:text-amber-400"
                            : post.published
                              ? "text-accent"
                              : "text-muted"
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            scheduled
                              ? "bg-amber-500"
                              : post.published
                                ? "bg-accent"
                                : "bg-muted"
                          }`}
                        />
                        {scheduled
                          ? "Scheduled"
                          : post.published
                            ? "Published"
                            : "Draft"}
                      </span>
                      {scheduled && post.publish_at && (
                        <LocalDateTime
                          iso={post.publish_at}
                          className="mt-0.5 block font-body text-[12px] text-muted"
                        />
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <PostRowActions
                          id={post.id}
                          slug={post.slug}
                          title={post.title}
                          published={post.published}
                          featured={post.featured}
                          scheduled={scheduled}
                        />
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {pageCount > 1 && (
        <nav
          aria-label="Pagination"
          className="mt-6 flex flex-wrap items-center justify-center gap-2"
        >
          {page > 1 && (
            <Link
              href={`/admin?page=${page - 1}`}
              aria-label="Previous page"
              className="rounded-[6px] border border-border bg-surface px-3.5 py-2 font-heading text-[14px] font-semibold text-text transition-theme hover:border-accent hover:text-accent"
            >
              ←
            </Link>
          )}
          {paginationRange(page, pageCount).map((item, i) =>
            item === "…" ? (
              <span
                key={`dots-${i}`}
                className="flex h-10 w-8 items-center justify-center font-heading text-[14px] text-muted"
                aria-hidden="true"
              >
                …
              </span>
            ) : (
              <Link
                key={item}
                href={`/admin?page=${item}`}
                aria-current={item === page ? "page" : undefined}
                className={`h-10 min-w-[40px] rounded-[6px] border px-2 text-center font-heading text-[14px] font-semibold leading-[38px] transition-theme ${
                  item === page
                    ? "border-accent bg-accent text-white"
                    : "border-border bg-surface text-text hover:border-accent hover:text-accent"
                }`}
              >
                {item}
              </Link>
            )
          )}
          {page < pageCount && (
            <Link
              href={`/admin?page=${page + 1}`}
              aria-label="Next page"
              className="rounded-[6px] border border-border bg-surface px-3.5 py-2 font-heading text-[14px] font-semibold text-text transition-theme hover:border-accent hover:text-accent"
            >
              →
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
