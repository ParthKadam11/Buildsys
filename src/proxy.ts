import { NextResponse, type NextRequest } from "next/server";

/**
 * Pre-launch gate: while BUILDSYS_PRELAUNCH=1 (set only in the production
 * compose file), the workspace redirects to the wishlist and the simulation
 * API it calls is closed. The redirect is temporary so browsers do not cache
 * it past launch.
 */
export function proxy(request: NextRequest) {
  if (process.env.BUILDSYS_PRELAUNCH !== "1") return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  return NextResponse.redirect(new URL("/wishlist", request.url), 302);
}

export const config = {
  matcher: ["/workspace", "/workspace/:path*", "/api/simulate"],
};
