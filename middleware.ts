import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAdminArea = pathname.startsWith("/admin");
  // Public pages need no session check — and now cost no network call at all.
  if (!isAdminArea) return NextResponse.next();

  const isLoginPage = pathname === "/admin/login";
  const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);

  // Gate the admin panel: unauthenticated → login; authenticated on the
  // login page → dashboard.
  if (!isLoginPage && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.searchParams.set("redirectedFrom", pathname);
    return NextResponse.redirect(url);
  }

  if (isLoginPage && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  // Only the admin area is gated; everything else skips middleware entirely.
  matcher: ["/admin", "/admin/:path*"],
};
