"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/lib/supabase/client";
import { mergeMessages, olderMessageFilter, preservedScrollTop, MESSAGE_FIELDS, type ChatMessage } from "@/app/lib/messaging/message-history";
import { avatarDisplay, initialsFromName, loadConversationPhotos, messagePhotoPlacement } from "@/app/lib/messaging/conversation-photos";
import { applyPrefsPatch, replyExcerpt, saveConversationPrefs, visibleMessages, type ConversationPrefs } from "@/app/lib/messaging/conversation-desk";
import { groupedReactions, reactionFromRow, reactionsForMessage, removeReaction, toggleMemberReaction, upsertReaction, REACTION_GLYPHS, REACTION_KEYS, REACTION_LABELS, type MessageReaction, type ReactionKey } from "@/app/lib/messaging/reactions";
import { canSendTyping, otherIsTyping, shouldRefreshTyping, typingPayload, typingStatusFromChannel, typingTopic, TYPING_IDLE_MS, type TypingLink } from "@/app/lib/messaging/typing";
import { imageCommitCaption, imageDraftsSendable, MAX_IMAGES_PER_MESSAGE, messageText } from "@/app/lib/messaging/conversation-images";
import { isSupportedPhotoFile } from "@/app/lib/photos/photo-mime";
import ConversationMenu from "@/app/components/messaging/ConversationMenu";
import CommunicationLounge from "@/components/messaging/CommunicationLounge";

type ChatImage = { id: string; messageId: string; position: number | null; width: number | null; height: number | null; caption: string };
type CallHistoryItem = { id: string; caller_id: string; callee_id: string; call_type: "audio" | "video"; status: "ended" | "rejected" | "missed"; created_at: string; started_at: string | null; ended_at: string | null };
type ImageDraft = { key: string; previewUrl: string; status: "uploading" | "ready" | "error"; id?: string; width?: number; height?: number; file?: File };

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

type ChatIconName = "phone" | "video" | "mic" | "plus" | "send" | "image";

function ChatIcon({ name }: { name: ChatIconName }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<ChatIconName, React.ReactNode> = {
    phone: <><path {...common} d="M5 4h4l2 5-2.5 1.8a15 15 0 0 0 4.7 4.7L15 13l5 2v4a2 2 0 0 1-2 2C10 21 3 14 3 6a2 2 0 0 1 2-2Z" /></>,
    video: <><rect {...common} x="3" y="6" width="13" height="12" rx="2" /><path {...common} d="m16 10 5-3v10l-5-3" /></>,
    mic: <><rect {...common} x="9" y="2" width="6" height="13" rx="3" /><path {...common} d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></>,
    plus: <><path {...common} d="M12 5v14M5 12h14" /></>,
    send: <><path {...common} d="m22 2-7 20-4-9-9-4Z" /><path {...common} d="M22 2 11 13" /></>,
    image: <><rect {...common} x="3" y="3" width="18" height="18" rx="2" /><circle {...common} cx="8.5" cy="8.5" r="1.5" /><path {...common} d="m21 15-5-5L5 21" /></>
  };
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">{paths[name]}</svg>;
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
  const [communicationOpen, setCommunicationOpen] = useState(false);
  const [voiceNotesExpanded, setVoiceNotesExpanded] = useState(false);
  const [callRequest, setCallRequest] = useState<{ type: "audio" | "video"; id: number } | null>(null);
  const [callHistory, setCallHistory] = useState<CallHistoryItem[]>([]);
  const [otherMemberOnline, setOtherMemberOnline] = useState(false);
  const [undoPrefs, setUndoPrefs] = useState<ConversationPrefs | null>(null);
  const [reactions, setReactions] = useState<MessageReaction[]>([]);
  const [reactionsReady, setReactionsReady] = useState(false);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [images, setImages] = useState<ChatImage[]>([]);
  const [drafts, setDrafts] = useState<ImageDraft[]>([]);
  const [viewer, setViewer] = useState<{ items: ChatImage[]; index: number } | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [otherTyping, setOtherTyping] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);
  const pendingScrollRestore = useRef<{ height: number; top: number } | null>(null);
  const typingChannelRef = useRef<{ track: (payload: { typing: true }) => Promise<unknown>; untrack: () => Promise<unknown> } | null>(null);
  const typingIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const typingLink = useRef<TypingLink>("joining");


  // Android keyboards can shrink the visual viewport without updating 100dvh.
  // Publish the live visual viewport height so the composer stays directly above the keyboard.
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateViewport = () => {
      root.style.setProperty("--joyheart-visual-viewport-height", Math.round(viewport.height) + "px");
      root.style.setProperty("--joyheart-visual-viewport-offset-top", Math.round(viewport.offsetTop) + "px");
    };
    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    viewport.addEventListener("scroll", updateViewport);
    window.addEventListener("resize", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      viewport.removeEventListener("scroll", updateViewport);
      window.removeEventListener("resize", updateViewport);
      root.style.removeProperty("--joyheart-visual-viewport-height");
      root.style.removeProperty("--joyheart-visual-viewport-offset-top");
    };
  }, []);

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
    if (!supabase) return;
    const channel = supabase.channel("joyheart-call-presence-" + conversationId, { config: { presence: { key: currentUserId } } });
    const sync = () => {
      const state = channel.presenceState() as Record<string, Array<{ online?: boolean }>>;
      setOtherMemberOnline((state[otherMemberId] ?? []).some((entry) => entry.online === true));
    };
    channel.on("presence", { event: "sync" }, sync).on("presence", { event: "join" }, sync).on("presence", { event: "leave" }, sync);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") { void channel.track({ online: true, joinedAt: new Date().toISOString() }); sync(); }
      else if (status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") setOtherMemberOnline(false);
    });
    return () => { setOtherMemberOnline(false); void channel.untrack(); void supabase.removeChannel(channel); };
  }, [conversationId, currentUserId, otherMemberId]);

  useEffect(() => {
    let active = true;
    const loadCallHistory = async () => {
      try {
        const response = await fetch("/api/conversations/" + conversationId + "/call-history", {
          credentials: "same-origin",
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        if (!response.ok) return;
        const payload = await response.json() as { calls?: CallHistoryItem[] };
        if (active && Array.isArray(payload.calls)) setCallHistory(payload.calls);
      } catch {
        // Call history is supplementary; messaging remains available if it cannot load.
      }
    };
    void loadCallHistory();
    const refreshOnFocus = () => { if (document.visibilityState === "visible") void loadCallHistory(); };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [conversationId]);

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
    await refreshImages();
  }

  async function refreshImages() {
    const response = await fetch("/api/conversation-media/conversations/" + conversationId, { headers: { accept: "application/json" } });
    if (!response.ok) return;
    const payload = await response.json() as { images?: ChatImage[] };
    if (Array.isArray(payload.images)) setImages(payload.images);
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
        if (row.deleted_at) setReactions((current) => current.filter((reaction) => reaction.message_id !== row.id));
        if (row.sender_id !== currentUserId) {
          if (!row.delivered_at) void supabase.rpc("joyheart_mark_conversation_delivered", { p_conversation_id: conversationId });
          if (!row.read_at) void supabase.rpc("joyheart_mark_conversation_read", { p_conversation_id: conversationId });
        }
      }).subscribe((status) => {
        if (status === "SUBSCRIBED") {
          // A subscribed recipient client has received the current conversation history.
          void supabase.rpc("joyheart_mark_conversation_delivered", { p_conversation_id: conversationId });
        }
      });
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId, currentUserId]);

  useEffect(() => {
    void refreshImages();
    // Gallery rows are loaded by id. Message rows stay on MESSAGE_FIELDS.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const shown = visibleMessages(messages, prefs.hiddenBefore);
  const reactionIds = shown.filter((message) => !message.deleted_at).map((message) => message.id).join(",");

  useEffect(() => {
    if (!supabase) return;
    const ids = reactionIds ? reactionIds.split(",") : [];
    if (ids.length === 0) {
      setReactions([]);
      setReactionsReady(false);
      return;
    }
    let cancelled = false;
    void supabase.from("message_reactions").select("message_id,user_id,reaction,conversation_id").in("message_id", ids).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setReactionsReady(false);
        return;
      }
      setReactions(data.map((row) => reactionFromRow(row)).filter((row): row is MessageReaction => row !== null));
      setReactionsReady(true);
    });
    return () => { cancelled = true; };
  }, [conversationId, reactionIds]);

  useEffect(() => {
    if (!supabase) return;
    const channel = supabase.channel("joyheart-reactions-" + conversationId)
      .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions", filter: "conversation_id=eq." + conversationId }, (payload) => {
        setReactions((current) => {
          if (payload.eventType === "DELETE") {
            const oldRow = payload.old as { message_id?: string; user_id?: string };
            return removeReaction(current, oldRow.message_id ?? "", oldRow.user_id ?? "");
          }
          const row = reactionFromRow(payload.new as Record<string, unknown>);
          if (!row || (row.conversation_id && row.conversation_id !== conversationId)) return current;
          return upsertReaction(current, row);
        });
      }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [conversationId]);

  useEffect(() => {
    if (!supabase) return;
    const topic = typingTopic(conversationId);
    if (!topic) return;
    const channel = supabase.channel(topic, { config: { private: true, presence: { key: currentUserId } } });
    typingChannelRef.current = channel;
    typingLink.current = "joining";
    channel.on("presence", { event: "sync" }, () => {
      if (typingLink.current !== "subscribed") return;
      setOtherTyping(otherIsTyping(channel.presenceState() as Record<string, Array<{ typing?: boolean }>>, currentUserId, otherMemberId));
    });
    channel.subscribe((status) => {
      const next = typingStatusFromChannel(status, typingLink.current);
      typingLink.current = next;
      if (next === "subscribed") {
        setOtherTyping(otherIsTyping(channel.presenceState() as Record<string, Array<{ typing?: boolean }>>, currentUserId, otherMemberId));
        return;
      }
      if (typingIdle.current) clearTimeout(typingIdle.current);
      lastTypingSent.current = 0;
      setOtherTyping(false);
    });
    return () => {
      if (typingIdle.current) clearTimeout(typingIdle.current);
      const wasSubscribed = typingLink.current === "subscribed";
      typingLink.current = "closed";
      lastTypingSent.current = 0;
      setOtherTyping(false);
      typingChannelRef.current = null;
      if (wasSubscribed) void channel.untrack();
      void supabase.removeChannel(channel);
    };
  }, [conversationId, currentUserId, otherMemberId]);

  function stopTyping() {
    if (typingIdle.current) clearTimeout(typingIdle.current);
    lastTypingSent.current = 0;
    if (canSendTyping(typingLink.current, true)) void typingChannelRef.current?.untrack();
  }

  function noteTyping() {
    const channel = typingChannelRef.current;
    if (!channel || !canSendTyping(typingLink.current, !conversationClosed)) return;
    const now = Date.now();
    if (shouldRefreshTyping(lastTypingSent.current, now)) {
      lastTypingSent.current = now;
      void channel.track(typingPayload());
    }
    if (typingIdle.current) clearTimeout(typingIdle.current);
    typingIdle.current = setTimeout(() => stopTyping(), TYPING_IDLE_MS);
  }

  async function toggleReaction(messageId: string, key: ReactionKey) {
    if (!supabase || !reactionsReady || conversationClosed) return;
    const previous = reactions;
    setReactions(toggleMemberReaction(reactions, messageId, currentUserId, key));
    const removing = previous.some((row) => row.message_id === messageId && row.user_id === currentUserId && row.reaction === key);
    const result = removing
      ? await supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", currentUserId)
      : await supabase.from("message_reactions").upsert({ message_id: messageId, user_id: currentUserId, reaction: key, conversation_id: conversationId }, { onConflict: "message_id,user_id" });
    if (result.error) {
      setReactions(previous);
      setNotice("That reaction could not be saved.");
    }
  }

  async function uploadDraft(draftKey: string, file: File) {
    setDrafts((current) => current.map((draft) => draft.key === draftKey ? { ...draft, status: "uploading" } : draft));
    const form = new FormData();
    form.set("conversationId", conversationId);
    form.set("image", file);
    const response = await fetch("/api/conversation-media/images", {
      method: "POST",
      headers: { "Idempotency-Key": draftKey },
      body: form,
    });
    const payload = await response.json().catch(() => null) as { id?: string; width?: number; height?: number; error?: string; stage?: string } | null;
    const width = payload?.width;
    const height = payload?.height;
    if (!response.ok || !payload?.id || typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      setDrafts((current) => current.map((draft) => draft.key === draftKey ? { ...draft, status: "error" } : draft));
      setNotice(payload?.stage ? `${payload.error || "That image could not be uploaded."} (Reference: ${payload.stage})` : payload?.error || "That image could not be uploaded.");
      return;
    }
    setDrafts((current) => current.map((draft) => draft.key === draftKey ? {
      ...draft,
      status: "ready",
      id: payload.id,
      width,
      height,
    } : draft));
  }

  function addImages(list: FileList | null) {
    if (!list || editing) return;
    const selected = Array.from(list);
    const accepted = selected.filter((file) => isSupportedPhotoFile(file.name, file.type));
    const rejected = selected.length - accepted.length;
    const room = Math.max(0, MAX_IMAGES_PER_MESSAGE - drafts.length);
    const next = accepted.slice(0, room).map((file) => ({
      key: crypto.randomUUID(),
      previewUrl: URL.createObjectURL(file),
      status: "uploading" as const,
      file,
    }));
    if (next.length === 0) {
      setNotice(rejected > 0 ? "Choose a JPG, PNG or WebP image. If Android labels the photo as unknown, try selecting it directly from Gallery." : "You can add up to four images on one message.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (rejected > 0) setNotice("Some selected files were skipped. Choose JPG, PNG or WebP images.");
    else if (accepted.length > next.length) setNotice("Only four images can be added to one message.");
    else setNotice("");
    setDrafts((current) => [...current, ...next].slice(0, MAX_IMAGES_PER_MESSAGE));
    for (const draft of next) void uploadDraft(draft.key, draft.file);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function removeDraft(draft: ImageDraft) {
    if (draft.id) await fetch("/api/conversation-media/images/" + draft.id, { method: "DELETE" });
    URL.revokeObjectURL(draft.previewUrl);
    setDrafts((current) => current.filter((item) => item.key !== draft.key));
  }

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ready = drafts.filter((draft) => draft.status === "ready" && draft.id);
    if (!imageDraftsSendable(body, drafts) || busy || conversationClosed || !supabase) return;
    stopTyping();
    setBusy(true); setNotice("");
    if (ready.length === 0) {
      const { error } = await supabase.rpc("joyheart_send_message", { p_conversation_id: conversationId, p_body: body.trim(), p_reply_to_message_id: replyTo?.id ?? null });
      if (error) setNotice("Your message could not be sent. The conversation may be unavailable.");
      else { setBody(""); setReplyTo(null); stickToBottom.current = true; await refreshMessages(); }
      setBusy(false);
      return;
    }
    const { error } = await supabase.rpc("joyheart_commit_image_message", {
      p_conversation_id: conversationId,
      p_caption: imageCommitCaption(body),
      p_media_ids: ready.map((draft) => draft.id),
      p_reply_to_message_id: replyTo?.id ?? null,
    });
    if (error) setNotice("Your image could not be sent. The conversation may be unavailable.");
    else {
      for (const draft of drafts) URL.revokeObjectURL(draft.previewUrl);
      setDrafts([]);
      setBody("");
      setReplyTo(null);
      stickToBottom.current = true;
      await refreshMessages();
    }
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
    try { await navigator.clipboard.writeText(messageText(message.body)); setNotice("Message copied."); }
    catch { setNotice("Copy is unavailable in this browser."); }
  }

  async function unmatchMember() {
    if (!supabase || !window.confirm("Unmatch this member? You will no longer be able to message each other, and this match cannot be reopened.")) return;
    stopTyping();
    setBusy(true);
    const { error } = await supabase.rpc("joyheart_unmatch_member", { p_match_id: matchId });
    setBusy(false);
    if (error) setNotice("We could not end this match. Please try again.");
    else { setConversationClosed(true); setBody(""); setNotice("You have unmatched. This conversation is now closed."); }
  }

  async function passWithKindness() {
    if (!supabase || conversationClosed || busy) return;
    const confirmed = window.confirm("Archive this conversation for yourself? The other person will not be blocked or unmatched, and they can still message you.");
    if (!confirmed) return;
    const previous = prefs;
    const next = applyPrefsPatch(prefs, { archivedAt: new Date().toISOString() });
    setPrefs(next);
    setBusy(true);
    const saved = await saveConversationPrefs(supabase, currentUserId, conversationId, next);
    setBusy(false);
    if (!saved.ok) {
      setPrefs(previous);
      setNotice("We could not archive this conversation. Nothing was changed.");
      return;
    }
    setNotice("Conversation archived for you. No block or unmatch was made.");
    router.push("/matches");
  }

  async function blockMember() {
    if (!supabase || !window.confirm("Block this member? They will no longer be able to message you.")) return;
    stopTyping();
    const { error } = await supabase.rpc("joyheart_block_member", { p_target_id: otherMemberId });
    if (error) setNotice("We could not block this member. Please try again.");
    else { setConversationClosed(true); setBody(""); setNotice("This member has been blocked. This conversation is now closed."); }
  }

  const latestVisibleMessage = [...messages]
    .filter((message) => !message.deleted_at && (!prefs.hiddenBefore || message.created_at > prefs.hiddenBefore))
    .sort((left, right) => right.created_at.localeCompare(left.created_at))[0] ?? null;
  const turnStatus = !latestVisibleMessage ? "Start the conversation when you feel ready."
    : latestVisibleMessage.sender_id === currentUserId ? "Their turn — give them time to reply."
    : "Your turn — reply whenever you feel ready.";

  return <section className={"member-panel chat-layout chat-theme-" + prefs.theme + (menuOpen ? " with-menu" : "")}>
    <div className="chat-main-column">
    <header className="chat-topbar">
      <button type="button" className="chat-back" onClick={() => router.push("/matches")} aria-label="Back to matches">‹</button>
      <ChatAvatar name={otherDisplayName} src={avatarDisplay(photos[otherMemberId], photoFailed[otherMemberId] === true) === "photo" ? photos[otherMemberId] ?? null : null} onFail={() => setPhotoFailed((current) => ({ ...current, [otherMemberId]: true }))} />
      <div className="chat-topbar-copy"><strong>{otherDisplayName}</strong>{otherTyping ? <span>typing…</span> : null}</div>
      {!conversationClosed ? <div className="chat-call-actions" role="group" aria-label="Call this member"><button type="button" className="chat-call-button" aria-label="Start audio call" title="Audio call" onClick={() => { setVoiceNotesExpanded(false); setCallRequest({ type: "audio", id: Date.now() }); setCommunicationOpen(true); }}><ChatIcon name="phone" /></button><button type="button" className="chat-call-button" aria-label="Start video call" title="Video call" onClick={() => { setVoiceNotesExpanded(false); setCallRequest({ type: "video", id: Date.now() }); setCommunicationOpen(true); }}><ChatIcon name="video" /></button></div> : null}
      <button type="button" className="chat-topbar-menu" aria-expanded={menuOpen} aria-controls="conversation-menu" onClick={() => setMenuOpen((open) => !open)} aria-label="Conversation options">⋮</button>
    </header>
    <div className="conversation-toolbar chat-simple-status">
      {!conversationClosed ? <p className="conversation-turn-indicator" role="status">{turnStatus}</p> : <p className="conversation-turn-indicator" role="status">Conversation closed</p>}
      {prefs.milestoneVisible && matchedAt ? <p className="conversation-milestone">Matched {new Date(matchedAt).toLocaleDateString()}</p> : null}
    </div>

    <div className="chat-messages" ref={scrollerRef} onScroll={() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      stickToBottom.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    }} aria-live="polite">
      {hasMore ? <button type="button" className="member-action secondary" onClick={() => void loadEarlier()} disabled={loadingEarlier}>{loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}</button> : null}
      {historyError ? <p className="member-alert chat-history-status" role="status">{historyError}</p> : null}
      {messages.length === 0 && callHistory.length === 0 ? <div className="member-empty"><div className="empty-mark">♡</div><h2>Say hello</h2><p>Start with a kind message. Respect and kindness make every connection better.</p></div> : shown.length === 0 && messages.length > 0 ? <div className="member-empty"><h2>Hidden from your view</h2><p>Older messages are hidden for you only. Your match can still see them, and JoyHeart keeps them for safety review.</p></div> : [...shown.map((message) => ({ kind: "message" as const, at: message.created_at, message })), ...callHistory.map((call) => ({ kind: "call" as const, at: call.created_at, call }))].sort((a, b) => a.at.localeCompare(b.at)).map((entry) => {
        if (entry.kind === "call") {
          const call = entry.call;
          const outgoing = call.caller_id === currentUserId;
          const missed = call.status === "missed" || call.status === "rejected";
          const duration = call.started_at && call.ended_at ? Math.max(0, Math.round((Date.parse(call.ended_at) - Date.parse(call.started_at)) / 1000)) : 0;
          const durationLabel = duration > 0 ? Math.floor(duration / 60) + ":" + String(duration % 60).padStart(2, "0") : "";
          const label = missed ? (call.status === "missed" ? "Missed " : "Declined ") + call.call_type + " call" : call.call_type === "video" ? "Video call" : "Audio call";
          return <div key={"call-" + call.id} className={"chat-row chat-call-row" + (outgoing ? " mine" : "")}>
            <div className={"chat-call-card" + (missed ? " is-missed" : "")}>
              <span className="chat-call-card-icon" aria-hidden="true"><ChatIcon name={call.call_type === "video" ? "video" : "phone"} /></span>
              <span className="chat-call-card-copy"><strong>{label}</strong><span>{missed ? "Tap to call back" : durationLabel ? "Call · " + durationLabel : "Call ended"}</span></span>
              <time dateTime={call.created_at}>{new Date(call.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
              {missed && !conversationClosed ? <button type="button" className="chat-call-back-action" aria-label={"Call " + otherDisplayName + " back"} onClick={() => { setCallRequest({ type: call.call_type, id: Date.now() }); setCommunicationOpen(true); }}>Call back</button> : null}
            </div>
          </div>;
        }
        const message = entry.message;
        const placement = messagePhotoPlacement(message.sender_id, currentUserId);
        const own = placement.own;
        const name = own ? currentDisplayName : otherDisplayName;
        const photoSrc = avatarDisplay(photos[message.sender_id], photoFailed[message.sender_id] === true) === "photo" ? photos[message.sender_id] ?? null : null;
        const quoted = message.reply_to_message_id ? shown.find((item) => item.id === message.reply_to_message_id) : null;
        return <div key={message.id} className={"chat-row" + (own ? " mine" : "")}>
          <ChatAvatar name={name} src={photoSrc} onFail={() => setPhotoFailed((current) => ({ ...current, [message.sender_id]: true }))} />
          <div className="chat-stack">
          <article id={"message-" + message.id} className={"chat-bubble " + (own ? "mine" : "")}>
          {message.reply_to_message_id ? <div className="chat-reply-preview"><strong>{quoted ? (quoted.sender_id === currentUserId ? "You" : otherDisplayName) : "Earlier message"}</strong><span>{quoted ? replyExcerpt(quoted.deleted_at ? "Deleted message" : messageText(quoted.body)) : "Not in this view"}</span></div> : null}
          <div>{message.deleted_at ? "This message was deleted" : messageText(message.body)}</div>
          {!message.deleted_at && images.some((image) => image.messageId === message.id) ? <div className="chat-image-grid">{images.filter((image) => image.messageId === message.id).map((image) => <button type="button" key={image.id} onClick={() => setViewer({ items: images.filter((item) => item.messageId === message.id), index: images.filter((item) => item.messageId === message.id).findIndex((item) => item.id === image.id) })}><img src={"/api/conversation-media/images/" + image.id + "/thumb"} alt="" referrerPolicy="no-referrer" /></button>)}</div> : null}
          <small style={{display:"block",opacity:.7,marginTop:6}}>{new Date(message.created_at).toLocaleString()}{message.edited_at && !message.deleted_at ? " · edited" : ""}{own && !message.deleted_at ? (message.read_at ? " · ✓✓ Seen" : message.delivered_at ? " · ✓✓ Delivered" : " · ✓ Sent") : ""}</small>
          {!message.deleted_at && <div className="chat-message-tools">
            <button type="button" className="chat-message-more" aria-label="Message actions" aria-expanded={actionsFor === message.id} onClick={() => setActionsFor((current) => current === message.id ? null : message.id)}>⋯</button>
            {actionsFor === message.id && <div className="chat-message-actions" role="menu" aria-label="Message actions">
              <button type="button" role="menuitem" onClick={() => { void copyMessage(message); setActionsFor(null); }}>Copy</button>
              {!conversationClosed && <button type="button" role="menuitem" onClick={() => { setReplyTo(message); setEditing(null); setActionsFor(null); }}>Reply</button>}
              {own && !conversationClosed && <button type="button" role="menuitem" onClick={() => { setEditing(message); setDrafts([]); setBody(messageText(message.body)); setReplyTo(null); setActionsFor(null); }}>Edit</button>}
              {own && !conversationClosed && <button type="button" role="menuitem" onClick={() => { setActionsFor(null); void deleteMessage(message); }} disabled={busy}>Delete</button>}
              {!own && !conversationClosed && <button type="button" role="menuitem" onClick={() => router.push(`/report?member=${encodeURIComponent(otherMemberId)}&conversation=${encodeURIComponent(conversationId)}&message=${encodeURIComponent(message.id)}`)}>Report</button>}
            </div>}
          </div>}
          </article>
          {reactionsReady && !message.deleted_at && !conversationClosed ? <div className="chat-reactions" role="group" aria-label={"Reactions on " + name + "'s message"}>
            {groupedReactions(reactionsForMessage(reactions, message), currentUserId, otherMemberId, otherDisplayName).map((group) => <button type="button" key={group.key} className="chat-reaction" aria-pressed={group.mine} aria-label={group.label + ", " + group.count + ". " + group.who} onClick={() => void toggleReaction(message.id, group.key)}><span aria-hidden="true">{group.glyph}</span><span>{group.count}</span></button>)}
            <button type="button" className="chat-reaction chat-reaction-add" aria-expanded={pickerFor === message.id} aria-label="Add a reaction" onClick={() => setPickerFor((current) => current === message.id ? null : message.id)}><span aria-hidden="true">♡</span></button>
            {pickerFor === message.id ? <div className="chat-reaction-picker" role="group" aria-label="Choose a reaction">{REACTION_KEYS.map((key) => <button type="button" key={key} className="chat-reaction" aria-label={REACTION_LABELS[key]} onClick={() => { setPickerFor(null); void toggleReaction(message.id, key); }}><span aria-hidden="true">{REACTION_GLYPHS[key]}</span></button>)}</div> : null}
          </div> : null}
          </div>
        </div>;
      })}
    </div>
    {notice && <p className="member-alert" role="status">{notice} {undoPrefs ? <button type="button" onClick={() => { const previous = undoPrefs; setUndoPrefs(null); void updatePrefs(previous); }}>Undo</button> : null}</p>}
    <p className="chat-typing" role="status" aria-live="polite">{otherTyping ? "Typing…" : ""}</p>
    <CommunicationLounge voiceNotesExpanded={voiceNotesExpanded} open={communicationOpen} conversationId={conversationId} currentUserId={currentUserId} otherMemberId={otherMemberId} otherMemberOnline={otherMemberOnline} closed={conversationClosed} otherName={otherDisplayName} otherPhotoUrl={photos[otherMemberId] ?? null} callRequest={callRequest} onDraft={(text) => { setEditing(null); setReplyTo(null); setBody(text); setCommunicationOpen(false); }} onClose={() => { setCommunicationOpen(false); setVoiceNotesExpanded(false); }} />
    {!conversationClosed && <form className="chat-compose" onSubmit={editing ? saveEdit : sendMessage}>
      {(replyTo || editing) && <div className="chat-compose-context">
        <div className="chat-compose-context-copy">
          <strong>{editing ? "Editing message" : "Replying to " + (replyTo?.sender_id === currentUserId ? "you" : otherDisplayName)}</strong>
          {!editing && <span>{replyExcerpt(messageText(replyTo?.body))}</span>}
        </div>
        <button type="button" className="chat-compose-context-close" aria-label={editing ? "Cancel editing" : "Cancel reply"} onClick={() => { setReplyTo(null); setEditing(null); }}>×</button>
      </div>}
      {drafts.length > 0 && <div className="chat-drafts">{drafts.map((draft) => <div key={draft.key} className="chat-draft">
        <img src={draft.previewUrl} alt="" />
        <button type="button" onClick={() => void removeDraft(draft)}>Remove</button>
        {draft.status === "uploading" ? <span>Uploading…</span> : null}
        {draft.status === "error" && draft.file ? <button type="button" onClick={() => void uploadDraft(draft.key, draft.file as File)}>Retry</button> : null}
      </div>)}</div>}
      <textarea aria-label={editing ? "Edit message" : "Your message"} maxLength={4000} placeholder={editing ? "Edit your message…" : "Write a message…"} value={body} onBlur={() => stopTyping()} onChange={(event) => { setBody(event.target.value); noteTyping(); }} />
      {!editing ? <button type="button" className="member-action secondary chat-voice-open" aria-label="Record a voice note" title="Record voice note" onClick={() => { setCallRequest(null); setVoiceNotesExpanded(true); setCommunicationOpen(true); }}><ChatIcon name="mic" /></button> : null}
      {!editing ? <label className="member-action secondary chat-image-picker" aria-label="Add photos" title="Add photos"><ChatIcon name="plus" /><input ref={fileRef} type="file" accept="image/*" multiple onChange={(event) => addImages(event.target.files)} /></label> : null}
      {!editing && images.length > 0 ? <button className="member-action secondary chat-gallery-button" type="button" aria-label="Open conversation photos" title="Open conversation photos" onClick={() => setGalleryOpen(true)}><ChatIcon name="image" /></button> : null}
      <button className="member-action chat-send-button" type="submit" aria-label={editing ? "Save edit" : "Send message"} title={editing ? "Save edit" : "Send message"} disabled={busy || (editing ? !body.trim() : !imageDraftsSendable(body, drafts))}>{busy ? "…" : editing ? "✓" : <ChatIcon name="send" />}</button>
    </form>}
    <p className="chat-privacy-note">Messages are private. Reports are confidential.</p>
    </div>
    {menuOpen ? <ConversationMenu otherName={otherDisplayName} matchedAt={matchedAt} prefs={prefs} messages={shown} busy={busy} onChange={(patch) => void updatePrefs(patch)} onInsert={(text) => { setEditing(null); setReplyTo(null); setBody(text); }} onBlock={() => void blockMember()} onUnmatch={() => void unmatchMember()} onReport={() => router.push(`/report?member=${encodeURIComponent(otherMemberId)}&conversation=${encodeURIComponent(conversationId)}`)} /> : null}
    {viewer && viewer.items[viewer.index] ? <div className="chat-viewer" role="dialog" aria-modal="true" aria-label="Image viewer">
      <button type="button" className="member-action secondary" onClick={() => setViewer(null)}>Close</button>
      {viewer.items.length > 1 ? <button type="button" className="member-action secondary" onClick={() => setViewer({ items: viewer.items, index: (viewer.index + viewer.items.length - 1) % viewer.items.length })}>Previous</button> : null}
      <img src={"/api/conversation-media/images/" + viewer.items[viewer.index].id} alt="" referrerPolicy="no-referrer" />
      {viewer.items.length > 1 ? <button type="button" className="member-action secondary" onClick={() => setViewer({ items: viewer.items, index: (viewer.index + 1) % viewer.items.length })}>Next</button> : null}
    </div> : null}
    {galleryOpen ? <div className="chat-viewer" role="dialog" aria-modal="true" aria-label="Conversation photos">
      <button type="button" className="member-action secondary" onClick={() => setGalleryOpen(false)}>Close</button>
      <div className="chat-image-grid">{images.map((image, index) => <button type="button" key={image.id} onClick={() => { setGalleryOpen(false); setViewer({ items: images, index }); }}><img src={"/api/conversation-media/images/" + image.id + "/thumb"} alt="" referrerPolicy="no-referrer" /></button>)}</div>
    </div> : null}
  </section>;
}
