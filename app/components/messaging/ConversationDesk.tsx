"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/lib/supabase/client";
import { MemberShareButton } from "@/app/components/profile/MemberActions";
import {
  BUILTIN_FILTERS,
  applyPrefsPatch,
  conversationIsUnread,
  filterConversations,
  listLabels,
  saveConversationPrefs,
  sortConversations,
  type ConversationPrefs,
  type DeskConversation,
} from "@/app/lib/messaging/conversation-desk";

const FILTER_LABELS: Record<(typeof BUILTIN_FILTERS)[number], string> = {
  all: "All", unread: "Unread", pinned: "Pinned", favorites: "Favorites", archived: "Archived", muted: "Muted",
};

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "J";
}

function messageTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const startOfDay = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const dayDelta = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (dayDelta === 0) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (dayDelta === 1) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function ConversationDesk({ items, prefsAvailable, userId }: { items: DeskConversation[]; prefsAvailable: boolean; userId: string }) {
  const [rows, setRows] = useState(items);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    void Promise.all(items.map(async (item) => {
      try {
        const response = await fetch("/api/profile-photos/conversation/" + encodeURIComponent(item.otherMemberId));
        if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("image/")) return;
        const blob = await response.blob();
        if (!blob.size) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        if (!cancelled) setPhotos((current) => ({ ...current, [item.otherMemberId]: url }));
      } catch { /* Keep the initials fallback when a photo is unavailable. */ }
    }));
    return () => { cancelled = true; urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [items]);
  useEffect(() => {
    if (!supabase || items.length === 0) return;
    let active = true;
    const ids = new Set(items.map((item) => item.conversationId));
    const channel = supabase.channel("joyheart-inbox-live-" + userId)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
        const row = (payload.new ?? payload.old) as { conversation_id?: string } | undefined;
        const conversationId = row?.conversation_id;
        if (!conversationId || !ids.has(conversationId)) return;
        void (async () => {
          const [unread, latest] = await Promise.all([
            supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).neq("sender_id", userId).is("read_at", null),
            supabase.from("messages").select("body,created_at,deleted_at").eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          ]);
          if (!active || unread.error || latest.error) return;
          const message = latest.data;
          setRows((current) => sortConversations(current
            .map((item) => item.conversationId !== conversationId ? item : {
              ...item,
              unreadCount: unread.count ?? 0,
              lastMessage: message?.deleted_at ? "Message deleted" : message?.body || "Say hello and start your conversation.",
              lastMessageAt: message?.created_at || item.matchedAt,
            })));
        })();
      })
      .subscribe();
    return () => { active = false; void supabase.removeChannel(channel); };
  }, [items, userId]);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ label: string; previous: DeskConversation[] } | null>(null);
  const [listName, setListName] = useState("");
  const labels = listLabels(rows);
  const visible = useMemo(() => filterConversations(rows, query, filter), [rows, query, filter]);
  // Show each matched member once in the horizontal match strip, even if legacy
  // data contains more than one conversation for the same pair.
  const recentMatches = useMemo(() => {
    const sorted = [...rows].sort((a, b) => Date.parse(b.matchedAt) - Date.parse(a.matchedAt));
    const seen = new Set<string>();
    return sorted.filter((item) => {
      if (seen.has(item.otherMemberId)) return false;
      seen.add(item.otherMemberId);
      return true;
    }).slice(0, 12);
  }, [rows]);
  const matchNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of recentMatches) counts.set(item.displayName, (counts.get(item.displayName) ?? 0) + 1);
    return counts;
  }, [recentMatches]);

  async function commit(next: DeskConversation[], previous: DeskConversation[], label: string) {
    if (!supabase || !prefsAvailable) {
      setNotice("Conversation organization is unavailable right now. Your messages are unchanged.");
      return;
    }
    setBusy(true);
    setRows(next);
    const changed = next.filter((item, index) => item.prefs !== previous[index]?.prefs);
    const saved = await Promise.all(changed.map((item) => saveConversationPrefs(supabase, userId, item.conversationId, item.prefs)));
    setBusy(false);
    if (saved.some((result) => !result.ok)) {
      setRows(previous);
      setNotice("That change could not be saved. Your messages were not changed.");
      return;
    }
    setUndo({ label, previous });
    setSelected([]);
    setNotice(label + " You can undo this.");
  }

  function patchSelected(patch: Partial<ConversationPrefs>, label: string) {
    if (selected.length === 0) return;
    const previous = rows;
    const next = rows.map((item) => selected.includes(item.conversationId) ? { ...item, prefs: applyPrefsPatch(item.prefs, patch) } : item);
    void commit(next, previous, label);
  }

  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  return <div className="conversation-desk inbox-redesign">
    <header className="inbox-heading">
      <div><p className="inbox-eyebrow">JOYHEART CONNECTIONS</p><h1>Chat</h1><p>Your conversations, all in one place.</p></div>
      <span className="inbox-count">{rows.length} {rows.length === 1 ? "match" : "matches"}</span>
    </header>

    {rows.length > 0 ? <section className="new-matches" aria-labelledby="new-matches-heading">
      <div className="inbox-section-heading"><h2 id="new-matches-heading">Your matches</h2><span>{rows.length}</span></div>
      <div className="new-match-strip">
        {recentMatches.map((item) => <Link className="new-match-person" href={"/messages/" + item.conversationId} key={item.conversationId} aria-label={"Open chat with " + item.displayName}>
          <span className="new-match-avatar">{photos[item.otherMemberId] ? <img src={photos[item.otherMemberId]} alt="" /> : initials(item.displayName)}</span><span className="new-match-label"><strong>{item.displayName}</strong>{(matchNameCounts.get(item.displayName) ?? 0) > 1 ? <small>{item.place}</small> : null}</span>
        </Link>)}
      </div>
    </section> : null}

    {!prefsAvailable ? <p className="member-alert">Conversation organization is temporarily unavailable. You can still open every conversation and send messages.</p> : null}

    <section className="inbox-messages" aria-labelledby="messages-heading">
      <div className="inbox-section-heading"><h2 id="messages-heading">Messages</h2><span>{rows.filter(conversationIsUnread).length ? rows.filter(conversationIsUnread).length + " unread" : "All caught up"}</span></div>
      <label className="conversation-search-label" htmlFor="desk-search">Search conversations</label>
      <input className="inbox-search" id="desk-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name or location" />
      <details className="inbox-organize">
        <summary>Filter and organize</summary>
        <div className="conversation-filters" role="toolbar" aria-label="Filter and organize conversations">
          {BUILTIN_FILTERS.map((item) => <button type="button" key={item} className={filter === item ? "is-selected" : ""} aria-pressed={filter === item} onClick={() => setFilter(item)}>{FILTER_LABELS[item]}</button>)}
          {labels.map((label) => <button type="button" key={label} className={filter === label ? "is-selected" : ""} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
        </div>
      </details>
      {selected.length > 0 ? <div className="conversation-bulk" aria-label="Selected conversations">
        <span>{selected.length} selected</span>
        <button type="button" disabled={busy} onClick={() => patchSelected({ pinnedAt: new Date().toISOString() }, "Pinned.")}>Pin</button>
        <button type="button" disabled={busy} onClick={() => patchSelected({ pinnedAt: null }, "Unpinned.")}>Unpin</button>
        <button type="button" disabled={busy} onClick={() => patchSelected({ favoritedAt: new Date().toISOString() }, "Added to favorites.")}>Favorite</button>
        <button type="button" disabled={busy} onClick={() => patchSelected({ archivedAt: new Date().toISOString() }, "Archived.")}>Archive</button>
        <button type="button" disabled={busy} onClick={() => patchSelected({ markedUnreadAt: new Date().toISOString() }, "Marked unread for you.")}>Mark unread</button>
        <form onSubmit={(event) => { event.preventDefault(); patchSelected({ listLabel: listName }, "List updated."); }}>
          <label htmlFor="desk-list">Add to list</label><input id="desk-list" maxLength={40} value={listName} onChange={(event) => setListName(event.target.value)} /><button type="submit" disabled={busy}>Save list</button>
        </form>
      </div> : null}
      {notice ? <p className="member-alert" role="status">{notice} {undo ? <button type="button" disabled={busy} onClick={() => { const previous = undo.previous; setUndo(null); void commit(previous, rows, "Restored."); }}>Undo</button> : null}</p> : null}
      {visible.length === 0 ? <div className="inbox-empty"><span>♡</span><p>{rows.length ? "No conversations match this search or filter." : "Your conversations will appear here when you make a mutual match."}</p></div> : <div className="member-list inbox-list">{visible.map((item) => {
        const unread = conversationIsUnread(item);
        return <article className="member-list-item conversation-desk-item inbox-row" key={item.conversationId}>
          <label className="conversation-select"><input type="checkbox" checked={selected.includes(item.conversationId)} onChange={() => toggle(item.conversationId)} aria-label={"Select conversation with " + item.displayName} /></label>
          <Link className="inbox-row-main" href={"/messages/" + item.conversationId} aria-label={"Open conversation with " + item.displayName}>
            <span className="inbox-person-avatar">{photos[item.otherMemberId] ? <img src={photos[item.otherMemberId]} alt="" /> : initials(item.displayName)}</span>
            <span className="inbox-person-details">
              <span className="inbox-person-heading"><strong>{item.displayName}</strong><time dateTime={item.lastMessageAt}>{messageTime(item.lastMessageAt)}</time></span>
              <span className="inbox-last-message">{item.lastMessage || "Say hello and start your conversation."}</span>
              <span className="inbox-status">{item.unreadCount > 0 ? <span className="inbox-preview-unread">{item.unreadCount} new</span> : null}{item.prefs.pinnedAt ? "Pinned · " : ""}{item.prefs.favoritedAt ? "Favorite · " : ""}{item.prefs.notifications === "muted" ? "Muted · " : ""}{item.place}</span>
            </span>
          </Link>
          <div className="inbox-row-actions"><Link className="member-action" href={"/messages/" + item.conversationId}>Open chat{item.unreadCount > 0 ? <span className="inbox-unread-count">{item.unreadCount}</span> : null}</Link><MemberShareButton memberId={item.otherMemberId} /></div>
        </article>;
      })}</div>}
    </section>
  </div>;
}
