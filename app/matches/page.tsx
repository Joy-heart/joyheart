import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { UnlikeButton } from "@/app/components/profile/MemberActions";
import ConversationDesk from "@/app/components/messaging/ConversationDesk";
import { PREF_FIELDS, defaultConversationPrefs, prefsFromRow, type DeskConversation } from "@/app/lib/messaging/conversation-desk";
export const metadata = { title: "Chat | JoyHeart", robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";
export const revalidate = 0;

type MatchRow = { id: string; member_low: string; member_high: string; created_at: string };

export default async function MatchesPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fmatches");

  const { data: matches, error } = await supabase
    .from("profile_matches")
    .select("id,member_low,member_high,created_at")
    .eq("status", "active")
    .or(`member_low.eq.${user.id},member_high.eq.${user.id}`)
    .order("created_at", { ascending: false });

  if (error) {
    return <main className="member-area inbox-page"><div className="member-panel"><div className="member-alert">Your matches are being prepared. This area will become available after the matching foundation is approved and installed.</div></div></main>;
  }

  const rows = (matches ?? []) as MatchRow[];
  const prefsResult = await supabase.from("conversation_member_prefs").select("conversation_id," + PREF_FIELDS).eq("user_id", user.id);
  const prefsAvailable = !prefsResult.error;
  const prefsByConversation = new Map<string, DeskConversation["prefs"]>();
  if (prefsAvailable) {
    for (const row of prefsResult.data ?? []) {
      if (row && typeof row.conversation_id === "string") prefsByConversation.set(row.conversation_id, prefsFromRow(row));
    }
  }
  const { data: outgoingLikes } = await supabase.from("profile_interactions").select("target_id,created_at").eq("actor_id", user.id).eq("action", "like").order("created_at", { ascending: false });
  const likedPeople = await Promise.all((outgoingLikes ?? []).map(async (like) => {
    const { data: profile } = await supabase.from("profiles").select("display_name,country,city").eq("user_id", like.target_id).maybeSingle();
    return { ...like, profile };
  }));
  const people = await Promise.all(rows.map(async (match) => {
    const otherId = match.member_low === user.id ? match.member_high : match.member_low;
    const [{ data: profile }, { data: conversation }] = await Promise.all([
      supabase.from("profiles").select("display_name,country,city").eq("user_id", otherId).maybeSingle(),
      supabase.from("conversations").select("id").eq("match_id", match.id).maybeSingle(),
    ]);
    const { count: unreadCount } = conversation?.id ? await supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversation.id).neq("sender_id", user.id).is("read_at", null) : { count: 0 };
    const { data: latestMessage } = conversation?.id ? await supabase.from("messages").select("body,created_at,deleted_at,sender_id").eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
    return { match, profile, conversation, unreadCount: unreadCount ?? 0, otherId, latestMessage };
  }));
  const deskItems: DeskConversation[] = people.flatMap(({ match, profile, conversation, unreadCount, otherId, latestMessage }) => {
    if (!conversation?.id) return [];
    return [{
      conversationId: conversation.id,
      matchId: match.id,
      otherMemberId: otherId,
      displayName: profile?.display_name || "JoyHeart member",
      place: [profile?.city, profile?.country].filter(Boolean).join(", ") || "International member",
      matchedAt: match.created_at,
      unreadCount,
      lastMessage: latestMessage?.deleted_at ? "Message deleted" : latestMessage?.body || "Say hello and start your conversation.",
      lastMessageAt: latestMessage?.created_at || match.created_at,
      prefs: prefsByConversation.get(conversation.id) ?? defaultConversationPrefs(),
    }];
  });
  const preparing = people.filter(({ conversation }) => !conversation?.id).length;

  return <main className="member-area inbox-page">
    <section className="member-panel inbox-panel">
      {people.length === 0 ? <div className="member-empty"><div className="empty-mark">♡</div><h2>Your story starts here</h2><p>When you and another member both like each other, your match will appear here. Take your time and connect with intention.</p><Link className="member-action" href="/discover">Discover people</Link></div> : <ConversationDesk items={deskItems} prefsAvailable={prefsAvailable} userId={user.id} />}
      {preparing > 0 ? <p className="conversation-menu-note">{preparing} conversation{preparing === 1 ? " is" : "s are"} still being prepared.</p> : null}
    </section>
    <details className="member-panel sent-likes-panel">
      <summary>Likes you have sent <span>{likedPeople.length}</span></summary>
      <p className="safety-report-hint">You can remove a like here if it has not become a match. Existing matches are managed separately.</p>
      {likedPeople.length === 0 ? <p>You have no pending outgoing likes.</p> : <div className="member-list">{likedPeople.map((item) => <article className="member-list-item" key={item.target_id}><div><strong>{item.profile?.display_name || "JoyHeart member"}</strong><small>{[item.profile?.city,item.profile?.country].filter(Boolean).join(", ")}</small></div><UnlikeButton memberId={item.target_id} /></article>)}</div>}
    </details>
  </main>;
}
