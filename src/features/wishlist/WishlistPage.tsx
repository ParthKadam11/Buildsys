"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Loader2 } from "lucide-react";

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | { kind: "success"; email: string };

export default function WishlistPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<SubmitState>({ kind: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    root.dataset.theme = "light";
    return () => {
      if (previous) root.dataset.theme = previous;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setState({ kind: "error", message: "Enter your email address." });
      inputRef.current?.focus();
      return;
    }

    setState({ kind: "submitting" });
    try {
      const response = await fetch("/api/wishlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        email?: string;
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
              Leave your email and we will send you an access invite.
            </p>
          </div>

          {state.kind === "success" ? (
            <div className="wishlist-success" role="status" aria-live="polite">
              <div className="wishlist-success-head">
                <span className="wishlist-success-icon" aria-hidden="true">
                  <CheckCircle2 size={18} />
                </span>
                <span>
                  You are on the wishlist
                </span>
              </div>
              <p className="wishlist-success-copy">
                We have <span className="wishlist-success-email">{state.email}</span> saved and will
                reach out when your access is ready.
              </p>
              <div className="wishlist-success-actions">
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
                  ref={inputRef}
                  id="wishlist-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  enterKeyHint="send"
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

              {/* Note and error share one cell so an error never pushes the layout;
                  the alert region stays mounted so its text change is announced. */}
              <div className="wishlist-status">
                <p id="wishlist-email-note" className="wishlist-footnote" data-hidden={hasError || undefined}>
                  One email when your access is ready. No spam, unsubscribe anytime.
                </p>
                <p id="wishlist-email-error" className="wishlist-error" role="alert">
                  {hasError ? state.message : null}
                </p>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
