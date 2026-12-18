"use client";

import { useMemo, useState } from "react";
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
  type ConversationPrefs,
  type DeskConversation,
} from "@/app/lib/messaging/conversation-desk";

const FILTER_LABELS: Record<(typeof BUILTIN_FILTERS)[number], string> = {
  all: "All",
  unread: "Unread",
  pinned: "Pinned",
  favorites: "Favorites",
  archived: "Archived",
  muted: "Muted",
};

export default function ConversationDesk({ items, prefsAvailable, userId }: { items: DeskConversation[]; prefsAvailable: boolean; userId: string }) {
  const [rows, setRows] = useState(items);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ label: string; previous: DeskConversation[] } | null>(null);
  const [listName, setListName] = useState("");
  const labels = listLabels(rows);
  const visible = useMemo(() => filterConversations(rows, query, filter), [rows, query, filter]);

  async function commit(next: DeskConversation[], previous: DeskConversation[], label: string) {
    if (!supabase || !prefsAvailable) {
      setNotice("Conversation organization is waiting for the approved preference update. Messaging is unchanged.");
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

  return <div className="conversation-desk">
    {!prefsAvailable ? <p className="member-alert">Pinning, lists and archive will appear after the private preference update is approved. You can still open every conversation.</p> : null}
    <div className="conversation-desk-tools">
      <label className="conversation-search-label" htmlFor="desk-search">Search conversations</label>
      <input id="desk-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or place" />
      <div className="conversation-filters" role="toolbar" aria-label="Filter conversations">
        {BUILTIN_FILTERS.map((item) => <button type="button" key={item} className={filter === item ? "is-selected" : ""} aria-pressed={filter === item} onClick={() => setFilter(item)}>{FILTER_LABELS[item]}</button>)}
        {labels.map((label) => <button type="button" key={label} className={filter === label ? "is-selected" : ""} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
      </div>
    </div>
    {selected.length > 0 ? <div className="conversation-bulk" aria-label="Selected conversations">
      <span>{selected.length} selected</span>
      <button type="button" disabled={busy} onClick={() => patchSelected({ pinnedAt: new Date().toISOString() }, "Pinned.")}>Pin</button>
      <button type="button" disabled={busy} onClick={() => patchSelected({ pinnedAt: null }, "Unpinned.")}>Unpin</button>
      <button type="button" disabled={busy} onClick={() => patchSelected({ favoritedAt: new Date().toISOString() }, "Added to favorites.")}>Favorite</button>
      <button type="button" disabled={busy} onClick={() => patchSelected({ archivedAt: new Date().toISOString() }, "Archived.")}>Archive</button>
      <button type="button" disabled={busy} onClick={() => patchSelected({ markedUnreadAt: new Date().toISOString() }, "Marked unread for you.")}>Mark unread</button>
      <form onSubmit={(event) => { event.preventDefault(); patchSelected({ listLabel: listName }, "List updated."); }}>
        <label htmlFor="desk-list">Add to list</label>
        <input id="desk-list" maxLength={40} value={listName} onChange={(event) => setListName(event.target.value)} />
        <button type="submit" disabled={busy}>Save list</button>
      </form>
    </div> : null}
    {notice ? <p className="member-alert" role="status">{notice} {undo ? <button type="button" disabled={busy} onClick={() => { const previous = undo.previous; setUndo(null); void commit(previous, rows, "Restored."); }}>Undo</button> : null}</p> : null}
    {visible.length === 0 ? <p>No conversations in this view.</p> : <div className="member-list">{visible.map((item) => {
      const unread = conversationIsUnread(item);
      return <article className="member-list-item conversation-desk-item" key={item.conversationId}>
        <label className="conversation-select">
          <input type="checkbox" checked={selected.includes(item.conversationId)} onChange={() => toggle(item.conversationId)} aria-label={"Select conversation with " + item.displayName} />
        </label>
        <div>
          <strong>{item.prefs.pinnedAt ? "Pinned · " : ""}{item.displayName}</strong>
          <small>{item.place}{item.prefs.listLabel ? " · " + item.prefs.listLabel : ""}{item.prefs.favoritedAt ? " · Favorite" : ""}{item.prefs.notifications === "muted" ? " · Muted" : ""}{unread ? " · Unread for you" : ""}</small>
        </div>
        <div className="safety-report-actions">
          <Link className="member-action" href={"/messages/" + item.conversationId}>Open conversation{item.unreadCount > 0 ? ` · ${item.unreadCount} new` : ""}</Link>
          <MemberShareButton memberId={item.otherMemberId} />
        </div>
      </article>;
    })}</div>}
  </div>;
}
