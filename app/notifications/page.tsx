"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/app/lib/supabase/client";

type MemberNotification = {
  id: string;
  title: string;
  created_at: string;
  read_at: string | null;
  conversation_id: string;
  actor_id: string | null;
};

export default function NotificationsPage() {
  const [items, setItems] = useState<MemberNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [alertPermission, setAlertPermission] = useState("default");

  const load = useCallback(async () => {
    if (!supabase) { setError("Notifications are temporarily unavailable."); setLoading(false); return; }
    const { data, error: queryError } = await supabase
      .from("member_notifications")
      .select("id,title,created_at,read_at,conversation_id,actor_id")
      .order("created_at", { ascending: false })
      .limit(100);
    if (queryError) setError("Notifications are not available yet. Please try again later.");
    else { setItems((data ?? []) as MemberNotification[]); setError(""); }
    setLoading(false);
  }, []);

  useEffect(() => {
    if ("Notification" in window) setAlertPermission(Notification.permission);
    void load();
    if (!supabase) return;
    const channel = supabase.channel("joyheart-member-notifications")
      .on("postgres_changes", { event: "*", schema: "public", table: "member_notifications" }, () => { void load(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load]);

  async function openNotification(item: MemberNotification) {
    if (!supabase) return;
    if (!item.read_at) {
      const readAt = new Date().toISOString();
      const { error: updateError } = await supabase.from("member_notifications")
        .update({ read_at: readAt }).eq("id", item.id);
      if (!updateError) setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, read_at: readAt } : entry));
    }
    window.location.assign("/messages/" + encodeURIComponent(item.conversation_id));
  }

  async function enableAlerts() {
    if (!("Notification" in window)) { setAlertPermission("unsupported"); return; }
    const permission = await Notification.requestPermission();
    setAlertPermission(permission);
  }

  async function markAllRead() {
    if (!supabase) return;
    const ids = items.filter((item) => !item.read_at).map((item) => item.id);
    if (!ids.length) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase.from("member_notifications").update({ read_at: readAt }).in("id", ids);
    if (updateError) setError("We could not update your notifications. Please try again.");
    else setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at ?? readAt })));
  }

  return <main className="member-page notifications-page">
    <div className="notifications-heading">
      <div><p className="eyebrow">YOUR JOYHEART</p><h1>Notifications</h1><p>New messages and important activity will appear here.</p></div>
      <div className="notifications-heading-actions">{alertPermission === "default" || alertPermission === "denied" ? <button type="button" className="member-action secondary" onClick={() => void enableAlerts()}>{alertPermission === "denied" ? "Allow alerts in browser settings" : "Turn on alerts"}</button> : alertPermission === "granted" ? <span className="notification-permission-status">Browser alerts are on</span> : null}<button type="button" className="member-action secondary" onClick={() => void markAllRead()} disabled={!items.some((item) => !item.read_at)}>Mark all read</button></div>
    </div>
    {error ? <p className="member-alert" role="status">{error}</p> : null}
    {loading ? <p>Loading notifications…</p> : items.length === 0 ? <div className="member-empty"><div className="empty-mark">♡</div><h2>You’re all caught up</h2><p>When someone sends you a message, you’ll see it here.</p></div> : <div className="notification-list">
      {items.map((item) => <button type="button" className={"notification-item" + (item.read_at ? "" : " is-unread")} key={item.id} onClick={() => void openNotification(item)}>
        <span className="notification-icon" aria-hidden="true">♡</span>
        <span className="notification-copy"><strong>{item.title}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span>
        {!item.read_at ? <span className="notification-unread-dot" aria-label="Unread" /> : null}
      </button>)}
    </div>}
  </main>;
}
