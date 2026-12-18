"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/lib/supabase/client";
import { mergeMessages, olderMessageFilter, preservedScrollTop, MESSAGE_FIELDS, type ChatMessage } from "@/app/lib/messaging/message-history";
import { avatarDisplay, initialsFromName, loadConversationPhotos, messagePhotoPlacement } from "@/app/lib/messaging/conversation-photos";
import { applyPrefsPatch, replyExcerpt, saveConversationPrefs, visibleMessages, type ConversationPrefs } from "@/app/lib/messaging/conversation-desk";
import ConversationMenu from "@/app/components/messaging/ConversationMenu";

export type { ChatMessage };
export { MESSAGE_FIELDS };
const PAGE_SIZE = 100;

function ChatAvatar({ name, src, onFail }: { name: string; src: string | null; onFail: () => void }) {
  if (!src) {
    const letters = initialsFromName(name);
    return <span className="chat-avatar-fallback" aria-hidden="true">{letters || <img src="/joyheart-mark.svg" alt="" />}</span>;
  }
  return <img className="chat-avatar" src={src} alt="" referrerPolicy="no-referrer" onError={onFail} />;
}

export default function ConversationClient({ conversationId, matchId, currentUserId, otherMemberId, currentDisplayName = "You", otherDisplayName = "Your match", matchedAt = null, initialPrefs, prefsAvailable = true, initialMessages, initialHasMore }: { conversationId: string; matchId: string; currentUserId: string; otherMemberId: string; currentDisplayName?: string; otherDisplayName?: string; matchedAt?: string | null; initialPrefs: ConversationPrefs; prefsAvailable?: boolean; initialMessages: ChatMessage[]; initialHasMore: boolean }) {
  const router = useRouter();
  const [messages, setMessages] = useState(initialMessages);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [notice, setNotice] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [conversationClosed, setConversationClosed] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const [photoFailed, setPhotoFailed] = useState<Record<string, boolean>>({});
  const [prefs, setPrefs] = useState(initialPrefs);
  const [menuOpen, setMenuOpen] = useState(false);
  const [undoPrefs, setUndoPrefs] = useState<ConversationPrefs | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const pendingScrollRestore = useRef<{ height: number; top: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let urls: string[] = [];
    void loadConversationPhotos(currentUserId, otherMemberId).then((loaded) => {
      urls = Object.values(loaded).filter((url): url is string => typeof url === "string");
      if (cancelled) {
        for (const url of urls) URL.revokeObjectURL(url);
        return;
      }
      setPhotos(loaded);
    });
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [currentUserId, otherMemberId]);

  useEffect(() => {
    if (!prefs.markedUnreadAt || !prefsAvailable || !supabase) return;
    const next = applyPrefsPatch(prefs, { markedUnreadAt: null });
    setPrefs(next);
    void saveConversationPrefs(supabase, currentUserId, conversationId, next);
    // Opening the conversation clears the personal unread reminder once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  async function updatePrefs(patch: Partial<ConversationPrefs>) {
    if (!supabase || !prefsAvailable) {
      setNotice("Those conversation settings are waiting for the approved preference update.");
      return;
    }
    const previous = prefs;
    const next = applyPrefsPatch(prefs, patch);
    setPrefs(next);
    const saved = await saveConversationPrefs(supabase, currentUserId, conversationId, next);
    if (!saved.ok) {
      setPrefs(previous);
      setNotice("That setting could not be saved. Your messages were not changed.");
      return;
    }
    setUndoPrefs(previous);
    setNotice("Updated for you only. You can undo this.");
  }

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const restore = pendingScrollRestore.current;
    if (restore) {
      scroller.scrollTop = preservedScrollTop(restore.height, restore.top, scroller.scrollHeight);
      pendingScrollRestore.current = null;
      return;
    }
    if (stickToBottom.current) scroller.scrollTop = scroller.scrollHeight;
  }, [messages]);

  async function refreshMessages() {
    if (!supabase) return;
    const { data, error } = await supabase.from("messages").select(MESSAGE_FIELDS).eq("conversation_id", conversationId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE);
    if (!error && data) {
      stickToBottom.current = true;
      setMessages((current) => mergeMessages(current, data as ChatMessage[]));
    }
  }

  async function loadEarlier() {
    const oldest = messages[0];
    const scroller = scrollerRef.current;
    if (!supabase || !oldest || loadingEarlier || !hasMore) return;
    setLoadingEarlier(true);
    setHistoryError("");
    const { data, error } = await supabase.from("messages").select(MESSAGE_FIELDS).eq("conversation_id", conversationId).or(olderMessageFilter(oldest)).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE);
    setLoadingEarlier(false);
    if (error || !data) {
      setHistoryError("Earlier messages could not be loaded. Please try again.");
      return;
    }
    if (scroller) pendingScrollRestore.current = { height: scroller.scrollHeight, top: scroller.scrollTop };
    stickToBottom.current = false;
    setHasMore(data.length === PAGE_SIZE);
    setMessages((current) => mergeMessages(current, data as ChatMessage[]));
  }

  useEffect(() => {
    if (!supabase) return;
    void supabase.rpc("joyheart_mark_conversation_read", { p_conversation_id: conversationId });
    const channel = supabase.channel("joyheart-conversation-" + conversationId)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: "conversation_id=eq." + conversationId }, (payload) => {
        if (payload.eventType === "DELETE") {
          const oldRow = payload.old as { id?: string };
          if (oldRow.id) setMessages((current) => current.filter((message) => message.id !== oldRow.id));
          return;
        }
        const row = payload.new as ChatMessage;
        if (!row?.id) return;
        setMessages((current) => mergeMessages(current, [row]));
        if (row.sender_id !== currentUserId && !row.read_at) void supabase.rpc("joyheart_mark_conversation_read", { p_conversation_id: conversationId });
      }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId, currentUserId]);

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = body.trim();
    if (!clean || busy || conversationClosed || !supabase) return;
    setBusy(true); setNotice("");
    const { error } = await supabase.rpc("joyheart_send_message", { p_conversation_id: conversationId, p_body: clean, p_reply_to_message_id: replyTo?.id ?? null });
    if (error) setNotice("Your message could not be sent. The conversation may be unavailable.");
    else { setBody(""); setReplyTo(null); stickToBottom.current = true; await refreshMessages(); }
    setBusy(false);
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !editing || !body.trim()) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_edit_message", { p_message_id: editing.id, p_body: body.trim() });
    setBusy(false);
    if (error) setNotice("This message could not be edited. The edit window may have expired.");
    else { setEditing(null); setBody(""); setNotice("Message updated."); await refreshMessages(); }
  }

  async function deleteMessage(message: ChatMessage) {
    if (!supabase || !window.confirm("Delete this message? Its content is retained securely for safety review.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_delete_message", { p_message_id: message.id });
    setBusy(false);
    if (error) setNotice("This message could not be deleted. The deletion window may have expired.");
    else { setNotice("Message deleted."); await refreshMessages(); }
  }

  async function copyMessage(message: ChatMessage) {
    try { await navigator.clipboard.writeText(message.body); setNotice("Message copied."); }
    catch { setNotice("Copy is unavailable in this browser."); }
  }

  async function unmatchMember() {
    if (!supabase || !window.confirm("Unmatch this member? You will no longer be able to message each other, and this match cannot be reopened.")) return;
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_unmatch_member", { p_match_id: matchId });
    setBusy(false);
    if (error) setNotice("We could not end this match. Please try again.");
    else { setConversationClosed(true); setBody(""); setNotice("You have unmatched. This conversation is now closed."); }
  }

  async function blockMember() {
    if (!supabase || !window.confirm("Block this member? They will no longer be able to message you.")) return;
    const { error } = await supabase.rpc("joyheart_block_member", { p_target_id: otherMemberId });
    if (error) setNotice("We could not block this member. Please try again.");
    else { setConversationClosed(true); setBody(""); setNotice("This member has been blocked. This conversation is now closed."); }
  }

  const shown = visibleMessages(messages, prefs.hiddenBefore);

  return <section className={"member-panel chat-layout chat-theme-" + prefs.theme + (menuOpen ? " with-menu" : "")}>
    <div>
    <div className="conversation-toolbar">
      <button type="button" className="member-action secondary" aria-expanded={menuOpen} aria-controls="conversation-menu" onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? "Close menu" : "Conversation menu"}</button>
      {prefs.milestoneVisible && matchedAt ? <p className="conversation-milestone">Matched {new Date(matchedAt).toLocaleDateString()}</p> : null}
    </div>
    {!prefs.safetyReminderDismissedAt ? <p className="conversation-safety">Keep money, private contact details and meeting plans careful. Report and block stay in the conversation menu.</p> : null}
    <div className="chat-messages" ref={scrollerRef} onScroll={() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      stickToBottom.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    }} aria-live="polite">
      {hasMore ? <button type="button" className="member-action secondary" onClick={() => void loadEarlier()} disabled={loadingEarlier}>{loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}</button> : null}
      {historyError ? <p className="member-alert chat-history-status" role="status">{historyError}</p> : null}
      {messages.length === 0 ? <div className="member-empty"><div className="empty-mark">♡</div><h2>Say hello</h2><p>Start with a kind message. Respect and kindness make every connection better.</p></div> : shown.length === 0 ? <div className="member-empty"><h2>Hidden from your view</h2><p>Older messages are hidden for you only. Your match can still see them, and JoyHeart keeps them for safety review.</p></div> : shown.map((message) => {
        const placement = messagePhotoPlacement(message.sender_id, currentUserId);
        const own = placement.own;
        const name = own ? currentDisplayName : otherDisplayName;
        const photoSrc = avatarDisplay(photos[message.sender_id], photoFailed[message.sender_id] === true) === "photo" ? photos[message.sender_id] ?? null : null;
        const quoted = message.reply_to_message_id ? shown.find((item) => item.id === message.reply_to_message_id) : null;
        return <div key={message.id} className={"chat-row" + (own ? " mine" : "")}>
          <ChatAvatar name={name} src={photoSrc} onFail={() => setPhotoFailed((current) => ({ ...current, [message.sender_id]: true }))} />
          <article id={"message-" + message.id} className={"chat-bubble " + (own ? "mine" : "")}>
          {message.reply_to_message_id ? <div className="chat-reply-preview"><strong>{quoted ? (quoted.sender_id === currentUserId ? "You" : otherDisplayName) : "Earlier message"}</strong><span>{quoted ? replyExcerpt(quoted.deleted_at ? "Deleted message" : quoted.body) : "Not in this view"}</span></div> : null}
          <div>{message.deleted_at ? "This message was deleted" : message.body}</div>
          <small style={{display:"block",opacity:.7,marginTop:6}}>{new Date(message.created_at).toLocaleString()}{message.edited_at && !message.deleted_at ? " · edited" : ""}{own && message.read_at ? " · Seen" : ""}</small>
          {!message.deleted_at && <div className="chat-message-actions">
            <button type="button" onClick={() => void copyMessage(message)}>Copy</button>
            {!conversationClosed && <button type="button" onClick={() => { setReplyTo(message); setEditing(null); }}>Reply</button>}
            {own && !conversationClosed && <button type="button" onClick={() => { setEditing(message); setBody(message.body); setReplyTo(null); }}>Edit</button>}
            {own && !conversationClosed && <button type="button" onClick={() => void deleteMessage(message)} disabled={busy}>Delete</button>}
            {!own && !conversationClosed && <button type="button" onClick={() => router.push(`/report?member=${encodeURIComponent(otherMemberId)}&conversation=${encodeURIComponent(conversationId)}&message=${encodeURIComponent(message.id)}`)}>Report message</button>}
          </div>}
          </article>
        </div>;
      })}
    </div>
    {notice && <p className="member-alert" role="status">{notice} {undoPrefs ? <button type="button" onClick={() => { const previous = undoPrefs; setUndoPrefs(null); void updatePrefs(previous); }}>Undo</button> : null}</p>}
    {!conversationClosed && <form className="chat-compose" onSubmit={editing ? saveEdit : sendMessage}>
      {(replyTo || editing) && <div className="chat-compose-context">{editing ? "Editing your message" : "Replying to " + (replyTo ? (replyTo.sender_id === currentUserId ? "you" : otherDisplayName) : "") + ": " + replyExcerpt(replyTo?.body ?? "")} <button type="button" onClick={() => { setReplyTo(null); setEditing(null); setBody(""); }}>Cancel</button></div>}
      <textarea aria-label={editing ? "Edit message" : "Your message"} maxLength={4000} placeholder="Write a thoughtful message…" value={body} onChange={(event) => setBody(event.target.value)} />
      <button className="member-action" type="submit" disabled={busy || !body.trim()}>{busy ? "Saving…" : editing ? "Save edit" : "Send message"}</button>
    </form>}
    <p style={{color:"var(--joy-muted)",fontSize:".85rem",margin:0}}>Deleted messages are retained securely for safety review. Blocking or unmatching closes this conversation. Reports are private.</p>
    </div>
    {menuOpen ? <ConversationMenu otherName={otherDisplayName} matchedAt={matchedAt} prefs={prefs} messages={shown} busy={busy} onChange={(patch) => void updatePrefs(patch)} onInsert={(text) => { setEditing(null); setReplyTo(null); setBody(text); }} onBlock={() => void blockMember()} onUnmatch={() => void unmatchMember()} onReport={() => router.push(`/report?member=${encodeURIComponent(otherMemberId)}&conversation=${encodeURIComponent(conversationId)}`)} /> : null}
  </section>;
}
