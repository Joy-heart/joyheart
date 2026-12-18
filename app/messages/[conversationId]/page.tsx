import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import ConversationClient, { MESSAGE_FIELDS, type ChatMessage } from "@/app/components/messaging/ConversationClient";
import { chronological } from "@/app/lib/messaging/message-history";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/messages/${conversationId}`)}`);

  const { data: conversation } = await supabase.from("conversations").select("id,match_id,mode,status,last_sender_id,user_a_call_permission,user_b_call_permission").eq("id", conversationId).maybeSingle();
  if (!conversation) notFound();
  const { data: match } = await supabase.from("profile_matches").select("member_low,member_high,status").eq("id", conversation.match_id).maybeSingle();
  if (!match || match.status !== "active" || ![match.member_low, match.member_high].includes(user.id)) notFound();

  const otherId = match.member_low === user.id ? match.member_high : match.member_low;
  const [{ data: profile }, { data: messages, error }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", otherId).maybeSingle(),
    supabase.from("messages").select(MESSAGE_FIELDS).eq("conversation_id", conversationId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100),
  ]);
  const history = chronological((messages ?? []) as ChatMessage[]);

  return <main className="member-area">
    <div className="member-heading"><div><Link href="/matches" className="member-action secondary">← Matches</Link><h1 style={{marginTop:16}}>{profile?.display_name || "Your match"}</h1><p>A private conversation for the two of you.</p></div></div>
    {error ? <div className="member-panel"><div className="member-alert">Messages are temporarily unavailable. Please refresh the page or return to your matches and try again.</div></div> : <ConversationClient conversationId={conversationId} matchId={conversation.match_id} currentUserId={user.id} initialMessages={history} initialHasMore={history.length === 100} otherMemberId={otherId} meta={{ mode: (conversation.mode as "casual"|"matchmaking") ?? "matchmaking", status: conversation.status ?? "active", last_sender_id: conversation.last_sender_id, user_a_call_permission: conversation.user_a_call_permission ?? "none", user_b_call_permission: conversation.user_b_call_permission ?? "none" }} />}
  </main>;
}
