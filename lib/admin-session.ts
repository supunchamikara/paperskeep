import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

/** Is the current request signed in as the admin? */
export async function isAdmin(): Promise<boolean> {
  return verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * Guard for every admin read and write. Server actions are public POST
 * endpoints, so the middleware redirect is not enough on its own: with no
 * database-side row security anymore, this check is what protects the data.
 */
export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) throw new Error("Not authorized");
}
