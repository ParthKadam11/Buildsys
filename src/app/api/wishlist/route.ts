import { NextResponse } from "next/server";
import { saveWishlistEmail, wishlistSignupSchema } from "../../../lib/wishlist";

export async function POST(request: Request) {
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
    const result = await saveWishlistEmail(parsed.data.email, { source: parsed.data.source ?? "wishlist" });
    return NextResponse.json(
      {
        ok: true,
        email: result.entry.email,
        alreadyRegistered: result.status === "duplicate",
      },
      { status: result.status === "created" ? 201 : 200 },
    );
  } catch (err) {
    console.error("[api/wishlist]", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { ok: false, error: "Could not save your email right now. Please try again." },
      { status: 500 },
    );
  }
}
