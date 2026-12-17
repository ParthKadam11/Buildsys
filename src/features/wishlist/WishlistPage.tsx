"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Loader2 } from "lucide-react";

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | { kind: "success"; email: string; alreadyRegistered: boolean };

export default function WishlistPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<SubmitState>({ kind: "idle" });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setState({ kind: "error", message: "Enter your email address." });
      return;
    }

    setState({ kind: "submitting" });
    try {
      const response = await fetch("/api/wishlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, source: "wishlist" }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        email?: string;
        alreadyRegistered?: boolean;
        error?: string;
      };

      if (!response.ok || !data.ok) {
        setState({
          kind: "error",
          message: data.error ?? "Could not join the wishlist. Please try again.",
        });
        return;
      }

      setState({
        kind: "success",
        email: data.email ?? trimmed,
        alreadyRegistered: Boolean(data.alreadyRegistered),
      });
      setEmail("");
    } catch {
      setState({
        kind: "error",
        message: "Network error. Check your connection and try again.",
      });
    }
  }

  const isSubmitting = state.kind === "submitting";
  const hasError = state.kind === "error";

  return (
    <div id="top" className="wishlist-shell">
      <main className="wishlist-main">
        <section className="wishlist-card" aria-labelledby="wishlist-heading">
          <div className="wishlist-header">
            <p className="wishlist-eyebrow">Early Access</p>
            <h1 id="wishlist-heading" className="wishlist-title">
              Join the Buildsys wishlist
            </h1>
            <p className="wishlist-lead">
              Leave your email and we will send your access invite as soon as your spot opens up.
            </p>
          </div>

          {state.kind === "success" ? (
            <div className="wishlist-success" role="status" aria-live="polite">
              <div className="wishlist-success-head">
                <span className="wishlist-success-icon" aria-hidden="true">
                  <CheckCircle2 size={18} />
                </span>
                <span>
                  {state.alreadyRegistered ? "You are already on the wishlist" : "You are on the wishlist"}
                </span>
              </div>
              <p className="wishlist-success-copy">
                We have <span className="wishlist-success-email">{state.email}</span> saved and will
                reach out when your access is ready.
              </p>
              <div className="wishlist-success-actions">
                <Link href="/workspace" className="ui-button ui-button--primary">
                  Open workspace
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  className="ui-button ui-button--ghost"
                  onClick={() => setState({ kind: "idle" })}
                >
                  Use another email
                </button>
              </div>
            </div>
          ) : (
            <form className="wishlist-form" onSubmit={handleSubmit} noValidate>
              <div className="wishlist-field">
                <label className="wishlist-label" htmlFor="wishlist-email">
                  Work or personal email
                </label>
                <input
                  id="wishlist-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  placeholder="you@company.com"
                  className="wishlist-input"
                  value={email}
                  disabled={isSubmitting}
                  aria-invalid={hasError || undefined}
                  aria-describedby={hasError ? "wishlist-email-error" : "wishlist-email-note"}
                  onChange={(e) => {
                    setEmail(e.currentTarget.value);
                    if (hasError) setState({ kind: "idle" });
                  }}
                />
              </div>

              {hasError ? (
                <p id="wishlist-email-error" className="wishlist-error" role="alert">
                  {state.message}
                </p>
              ) : null}

              <button
                type="submit"
                className="ui-button ui-button--primary wishlist-submit"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                    Saving...
                  </>
                ) : (
                  <>
                    Request access
                    <ArrowRight size={15} aria-hidden="true" />
                  </>
                )}
              </button>

              <p id="wishlist-email-note" className="wishlist-footnote">
                One email when your access is ready. No spam, unsubscribe anytime.
              </p>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
