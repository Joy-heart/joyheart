"use client";

import Link from "next/link";

export default function ConversationError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="member-area">
      <section className="member-panel" role="alert" aria-live="assertive">
        <div className="member-alert">
          This conversation hit a loading problem. Your messages have not been changed.
          Please try again.
        </div>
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
