import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import ConversationClient from "@/app/components/messaging/ConversationClient";
import { loadMemberConversation } from "@/app/lib/messaging/message-history";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  const supabase = await createSupabaseServerClient();
  const loaded = await loadMemberConversation(supabase, conversationId);
  if (loaded.status === "unauthenticated") redirect(`/login?next=${encodeURIComponent(`/messages/${conversationId}`)}`);
  if (loaded.status === "not-found") notFound();

  return <main className="member-area">
    <div className="member-heading"><div><Link href="/matches" className="member-action secondary">← Matches</Link><h1 style={{marginTop:16}}>{loaded.status === "ready" ? loaded.displayName : "Your match"}</h1><p>A private conversation for the two of you.</p></div></div>
    {loaded.status === "unavailable" ? <div className="member-panel"><div className="member-alert">Messages are temporarily unavailable. Please refresh the page or return to your matches and try again.</div></div> : <ConversationClient conversationId={loaded.conversationId} matchId={loaded.matchId} currentUserId={loaded.currentUserId} currentDisplayName={loaded.currentDisplayName} otherDisplayName={loaded.displayName} matchedAt={loaded.matchedAt} initialPrefs={loaded.prefs} prefsAvailable={loaded.prefsAvailable} initialMessages={loaded.messages} initialHasMore={loaded.hasMore} otherMemberId={loaded.otherMemberId} />}
  </main>;
}
