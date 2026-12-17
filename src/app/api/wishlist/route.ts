import { NextResponse } from "next/server";
import { createRateLimiter, saveWishlistEmail, wishlistSignupSchema, WishlistFullError } from "../../../lib/wishlist";

const allow = createRateLimiter(5, 10 * 60 * 1000);

function clientAddress(request: Request): string {
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

export async function POST(request: Request) {
  if (!allow(clientAddress(request))) {
    return NextResponse.json(
      { ok: false, error: "Too many attempts. Please try again in a few minutes." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
  }

  const parsed = wishlistSignupSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Enter a valid email address.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }

  try {
    await saveWishlistEmail(parsed.data.email, { source: "wishlist" });
    // Same answer for new and existing emails, so the endpoint cannot be used
    // to check whether someone is on the list.
    return NextResponse.json({ ok: true, email: parsed.data.email }, { status: 200 });
  } catch (err) {
    if (!(err instanceof WishlistFullError)) {
      console.error("[api/wishlist]", err instanceof Error ? err.message : err);
    }
    return NextResponse.json(
      { ok: false, error: "Could not save your email right now. Please try again." },
      { status: 503 },
    );
  }
}
