import { NextResponse, type NextRequest } from "next/server";

/**
 * Pre-launch gate: while BUILDSYS_PRELAUNCH=1 (set only in the production
 * compose file), the workspace redirects to the wishlist. The redirect is
 * temporary so browsers do not cache it past launch.
 */
export function proxy(request: NextRequest) {
  if (process.env.BUILDSYS_PRELAUNCH !== "1") return NextResponse.next();
  return NextResponse.redirect(new URL("/wishlist", request.url), 302);
}

export const config = {
  matcher: ["/workspace", "/workspace/:path*"],
};
