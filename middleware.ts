import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/utils/supabase/middleware";

export async function middleware(request: NextRequest) {
  const { supabase, supabaseResponse } = createClient(request);

  // IMPORTANT: refresh the auth token. Do not run code between creating the
  // client and calling getUser(), or you may get random logouts.
  //
  // Guarded because this is a network call to Supabase Auth on every navigable
  // request: a rate limit (429 over_request_rate_limit), an outage or a
  // timeout would otherwise throw here and 500 the request — taking down every
  // page on the site, not just the authenticated ones. Failing to "no user" is
  // the safe direction: /admin closes, everything else is unaffected.
  let user = null;
  try {
    ({
      data: { user },
    } = await supabase.auth.getUser());
  } catch (error) {
    console.error("[middleware] auth session refresh failed:", error);
  }

  const { pathname } = request.nextUrl;
  const isAdminArea = pathname.startsWith("/admin");
  const isLoginPage = pathname === "/admin/login";

  // Gate the admin panel: unauthenticated → login; authenticated on the
  // login page → dashboard.
  if (isAdminArea && !isLoginPage && !user) {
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

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static assets, so the auth session is
     * refreshed on every navigable request — and only on those.
     *
     * Every match costs one `supabase.auth.getUser()` network call, so an
     * asset that slips through here is a wasted round-trip against Supabase's
     * auth rate limit. This list used to exclude images only, which was fine
     * until /tools/free-conva-studio arrived: 36 static files — scripts,
     * fonts, WASM, the ONNX model — each of which matched. A single visit
     * fired ~38 auth calls, enough to hit `over_request_rate_limit` (429) and
     * start failing the asset requests themselves, so the tool loaded
     * half-initialised or not at all.
     *
     * Extension-based, because that is what actually separates an asset from a
     * page here. Route handlers that end in an extension (/robots.txt,
     * /sitemap.xml, /rss.xml, /llms.txt) are public and read no session, so
     * skipping them is correct too. /admin has no extension and is untouched —
     * it is the one area this middleware gates.
     *
     * _vercel/ is Vercel's own namespace. Web Analytics loads its script from
     * /_vercel/insights/script.js (already skipped by the .js rule) but beacons
     * each page view to /_vercel/insights/event, which has no extension — so
     * without this it would cost one auth call per view, the same waste the
     * asset rule above exists to prevent.
     */
    "/((?!_next/|_vercel/|favicon\\.ico$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|bmp|html|htm|css|js|mjs|map|json|wasm|onnx|woff|woff2|ttf|otf|eot|txt|xml|pdf|zip|epub|csv|mp4|webm)$).*)",
  ],
};
