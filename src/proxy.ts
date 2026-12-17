import { NextResponse, type NextRequest } from "next/server";

/**
 * Pre-launch gate: while BUILDSYS_PRELAUNCH=1 (set only in the production
 * compose file), the workspace redirects to the wishlist and the simulation
 * API it calls is closed. When not in pre-launch (e.g. staging/beta), the
 * wishlist route redirects to the workspace. Redirects are temporary so
 * browsers do not cache them across launch.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isWishlist = pathname === "/wishlist" || pathname.startsWith("/wishlist/");

  if (process.env.BUILDSYS_PRELAUNCH !== "1") {
    if (isWishlist) {
      return NextResponse.redirect(new URL("/workspace", request.url), 302);
    }
    return NextResponse.next();
  }

  if (isWishlist) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  return NextResponse.redirect(new URL("/wishlist", request.url), 302);
}

export const config = {
  matcher: ["/workspace", "/workspace/:path*", "/wishlist", "/wishlist/:path*", "/api/simulate"],
};
