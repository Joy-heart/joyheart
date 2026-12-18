"use client";

import { useState } from "react";
import {
  CONVERSATION_THEMES,
  ICEBREAKERS,
  MENU_SECTIONS,
  extractSharedLinks,
  replyExcerpt,
  sanitizeListLabel,
  searchMessages,
  type ConversationPrefs,
} from "@/app/lib/messaging/conversation-desk";
import type { ChatMessage } from "@/app/lib/messaging/message-history";

export default function ConversationMenu({
  otherName,
  matchedAt,
  prefs,
  messages,
  busy,
  onChange,
  onInsert,
  onBlock,
  onUnmatch,
  onReport,
}: {
  otherName: string;
  matchedAt: string | null;
  prefs: ConversationPrefs;
  messages: ChatMessage[];
  busy: boolean;
  onChange: (patch: Partial<ConversationPrefs>) => void;
  onInsert: (text: string) => void;
  onBlock: () => void;
  onUnmatch: () => void;
  onReport: () => void;
}) {
  const [query, setQuery] = useState("");
  const [day, setDay] = useState("");
  const [label, setLabel] = useState(prefs.listLabel ?? "");
  const [confirmHide, setConfirmHide] = useState(false);
  const links = extractSharedLinks(messages);
  const found = searchMessages(messages, query, day);
  const titles = new Map(MENU_SECTIONS.map((section) => [section.id, section.title]));

  return <aside className="conversation-menu" id="conversation-menu" aria-labelledby="conversation-menu-title">
    <h2 id="conversation-menu-title">This conversation</h2>
    <p className="conversation-menu-note">Settings here belong only to you. They do not change what {otherName} can see.</p>

    <details open>
      <summary>{titles.get("settings")}</summary>
      <div className="conversation-menu-body">
        <button type="button" disabled={busy} onClick={() => onChange({ pinnedAt: prefs.pinnedAt ? null : new Date().toISOString() })}>{prefs.pinnedAt ? "Unpin conversation" : "Pin conversation"}</button>
        <button type="button" disabled={busy} onClick={() => onChange({ favoritedAt: prefs.favoritedAt ? null : new Date().toISOString() })}>{prefs.favoritedAt ? "Remove from favorites" : "Add to favorites"}</button>
        <button type="button" disabled={busy} onClick={() => onChange({ archivedAt: prefs.archivedAt ? null : new Date().toISOString() })}>{prefs.archivedAt ? "Unarchive" : "Archive"}</button>
        <button type="button" disabled={busy} onClick={() => onChange({ markedUnreadAt: prefs.markedUnreadAt ? null : new Date().toISOString() })}>{prefs.markedUnreadAt ? "Mark as read for you" : "Mark unread for you"}</button>
        <p className="conversation-menu-note">Marking unread is only a reminder on your list. It does not change read receipts.</p>
        <form onSubmit={(event) => { event.preventDefault(); onChange({ listLabel: sanitizeListLabel(label) }); }}>
          <label htmlFor="conversation-list-label">Custom list</label>
          <input id="conversation-list-label" maxLength={40} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="For example, This spring" />
          <button type="submit" disabled={busy}>Save list</button>
        </form>
        {confirmHide ? <div className="member-alert">
          <p>This hides messages up to this moment from your view only. {otherName} will still see them. JoyHeart does not delete the messages, so safety review can still use them.</p>
          <button type="button" disabled={busy} onClick={() => { setConfirmHide(false); onChange({ hiddenBefore: new Date().toISOString() }); }}>Hide my view</button>
          <button type="button" onClick={() => setConfirmHide(false)}>Cancel</button>
        </div> : <button type="button" onClick={() => setConfirmHide(true)}>Clear your view of this history</button>}
      </div>
    </details>

    <details>
      <summary>{titles.get("privacy")}</summary>
      <div className="conversation-menu-body">
        <p>Only you and {otherName} can open this conversation, and only while the match is active. Blocking or unmatching closes it. JoyHeart does not offer end-to-end encryption, and this menu is not a device lock.</p>
      </div>
    </details>

    <details>
      <summary>{titles.get("notifications")}</summary>
      <div className="conversation-menu-body">
        <button type="button" disabled={busy} aria-pressed={prefs.notifications === "muted"} onClick={() => onChange({ notifications: prefs.notifications === "muted" ? "all" : "muted" })}>{prefs.notifications === "muted" ? "Unmute this conversation" : "Mute this conversation"}</button>
        <p className="conversation-menu-note">Mute keeps the conversation quiet in your lists. Quiet hours and push delivery are not part of this update.</p>
      </div>
    </details>

    <details>
      <summary>{titles.get("media")}</summary>
      <div className="conversation-menu-body">
        {links.length === 0 ? <p>No links have been shared in the messages loaded here.</p> : <ul className="conversation-link-list">{links.map((url) => <li key={url}><a href={url} rel="noreferrer noopener" target="_blank">{url}</a></li>)}</ul>}
        <p className="conversation-menu-note">Photos, voice notes and documents are not part of messages yet. Profile photos stay on the private photo route.</p>
      </div>
    </details>

    <details>
      <summary>{titles.get("search")}</summary>
      <div className="conversation-menu-body">
        <label htmlFor="conversation-search">Search loaded messages</label>
        <input id="conversation-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="A word or phrase" />
        <label htmlFor="conversation-search-day">Date</label>
        <input id="conversation-search-day" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
        <p className="conversation-menu-note">This searches messages already loaded in this conversation, including earlier pages you have opened. It does not search hidden history.</p>
        <ul className="conversation-search-results">{found.map((message) => <li key={message.id}><button type="button" onClick={() => {
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          document.getElementById("message-" + message.id)?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        }}>{replyExcerpt(message.body, 80)}</button></li>)}</ul>
      </div>
    </details>

    <details>
      <summary>{titles.get("personalization")}</summary>
      <div className="conversation-menu-body conversation-themes">
        {CONVERSATION_THEMES.map((theme) => <button type="button" key={theme} aria-pressed={prefs.theme === theme} disabled={busy} onClick={() => onChange({ theme })}>{theme === "ivory" ? "Ivory" : theme === "evening" ? "Evening" : "Dusk"}</button>)}
      </div>
    </details>

    <details>
      <summary>{titles.get("relationship")}</summary>
      <div className="conversation-menu-body">
        <button type="button" disabled={busy} aria-pressed={prefs.milestoneVisible} onClick={() => onChange({ milestoneVisible: !prefs.milestoneVisible })}>{prefs.milestoneVisible ? "Hide match milestone" : "Show match milestone"}</button>
        {prefs.milestoneVisible && matchedAt ? <p>You matched on {new Date(matchedAt).toLocaleDateString()}.</p> : null}
        <p className="conversation-menu-note">Suggestions stay in the composer until you choose to send them.</p>
        {ICEBREAKERS.map((prompt) => <button type="button" key={prompt} onClick={() => onInsert(prompt)}>{prompt}</button>)}
      </div>
    </details>

    <details>
      <summary>{titles.get("safety")}</summary>
      <div className="conversation-menu-body">
        <button type="button" disabled={busy} onClick={() => onChange({ safetyReminderDismissedAt: prefs.safetyReminderDismissedAt ? null : new Date().toISOString() })}>{prefs.safetyReminderDismissedAt ? "Show the safety reminder" : "Hide the safety reminder"}</button>
        <button type="button" onClick={onReport}>Report member</button>
        <button type="button" disabled={busy} onClick={onBlock}>Block member</button>
        <button type="button" disabled={busy} onClick={onUnmatch}>Unmatch</button>
      </div>
    </details>
  </aside>;
}
