"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function ConversationError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Keep the original client-side exception available in the browser console
    // without sending message content, member data, or session details anywhere.
    console.error("[JoyHeart conversation rendering error]", {
      name: error.name,
      message: error.message,
      digest: error.digest ?? null,
    });
  }, [error]);

  const reference = error.digest?.trim() || "No error reference supplied";
  const technicalMessage = `${error.name || "Error"}: ${error.message || "No error message supplied"}`.slice(0, 400);

  return (
    <main className="member-area">
      <section className="member-panel" role="alert" aria-live="assertive">
        <div className="member-alert">
          This conversation hit a loading problem. Your messages have not been changed.
          Please try again.
        </div>
        <details className="member-alert">
          <summary>Error reference</summary>
          <p>{reference}</p>
        </details>
        <details className="member-alert">
          <summary>Technical details</summary>
          <p>{technicalMessage}</p>
        </details>
        <div className="member-actions">
          <button type="button" className="member-action" onClick={() => reset()}>
            Try again
          </button>
          <Link className="member-action secondary" href="/matches">
            Back to matches
          </Link>
        </div>
      </section>
    </main>
  );
}
