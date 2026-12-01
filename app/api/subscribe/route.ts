import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Newsletter subscribe endpoint — persists to the `subscribers` table.
 * Duplicate emails are treated as success so re-subscribing is idempotent.
 * (Contact-form messages go to /api/contact instead.)
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { email, name } = (body ?? {}) as {
    email?: unknown;
    name?: unknown;
  };

  if (typeof email !== "string" || !EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  let inserted: Record<string, unknown>[];
  try {
    // Duplicate email → no row returned → already subscribed; treat as success.
    inserted = await sql`insert into subscribers (email, name)
      values (${email.toLowerCase()}, ${typeof name === "string" ? name.slice(0, 200) : null})
      on conflict (email) do nothing returning id`;
  } catch (e) {
    console.error("subscribe insert:", (e as Error).message);
    return NextResponse.json(
      { error: "Could not save your subscription. Please try again." },
      { status: 500 }
    );
  }

  const alreadySubscribed = inserted.length === 0;

  return NextResponse.json(
    {
      message: alreadySubscribed
        ? "You're already on the list — thanks!"
        : "You're subscribed! Check your inbox to confirm.",
    },
    { status: 200 }
  );
}
