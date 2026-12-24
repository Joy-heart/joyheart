import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import ConversationClient from "@/app/components/messaging/ConversationClient";
import { loadMemberConversation } from "@/app/lib/messaging/message-history";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function ConversationUnavailable() {
  return <main className="member-area">
    <section className="member-panel" role="alert">
      <div className="member-alert">This conversation could not be loaded right now. Your messages have not been changed. Please return to your matches and open the conversation again.</div>
      <p><Link className="member-action secondary" href="/matches">Back to matches</Link></p>
    </section>
  </main>;
}

export default async function ConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  try {
    const supabase = await createSupabaseServerClient();
    const loaded = await loadMemberConversation(supabase, conversationId);
    if (loaded.status === "unauthenticated") redirect(`/login?next=${encodeURIComponent(`/messages/${conversationId}`)}`);
    if (loaded.status === "not-found") notFound();
    if (loaded.status === "unavailable") return <ConversationUnavailable />;

    return <main className="member-area">
      <ConversationClient conversationId={loaded.conversationId} matchId={loaded.matchId} currentUserId={loaded.currentUserId} currentDisplayName={loaded.currentDisplayName} otherDisplayName={loaded.displayName} matchedAt={loaded.matchedAt} initialPrefs={loaded.prefs} prefsAvailable={loaded.prefsAvailable} initialMessages={loaded.messages} initialHasMore={loaded.hasMore} otherMemberId={loaded.otherMemberId} />
    </main>;
  } catch (error) {
    // Next.js control-flow exceptions must retain their normal behaviour.
    if (error && typeof error === "object" && "digest" in error) {
      const digest = String((error as { digest?: unknown }).digest ?? "");
      if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_NOT_FOUND")) throw error;
    }
    return <ConversationUnavailable />;
  }
}
