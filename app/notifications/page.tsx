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

function decodeApplicationServerKey(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = window.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<MemberNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [alertPermission, setAlertPermission] = useState("default");
  const [pushStatus, setPushStatus] = useState("not-enabled");
  const [pushBusy, setPushBusy] = useState(false);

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
    let active = true;
    void (async () => {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (!active || userError || !userData.user || !("serviceWorker" in navigator)) return;
      try {
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        if (!active || !existing) return;
        const { data: owned, error: ownershipError } = await supabase
          .from("member_push_subscriptions")
          .select("id")
          .eq("endpoint", existing.endpoint)
          .maybeSingle();
        if (active && !ownershipError && owned) setPushStatus("registered");
      } catch {
        // Push support is optional; notification centre remains usable.
      }
    })();
    const channel = supabase.channel("joyheart-member-notifications")
      .on("postgres_changes", { event: "*", schema: "public", table: "member_notifications" }, () => { void load(); })
      .subscribe();
    return () => { active = false; void supabase.removeChannel(channel); };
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
    if (!( "Notification" in window)) { setAlertPermission("unsupported"); return; }
    const permission = await Notification.requestPermission();
    setAlertPermission(permission);
    if (permission !== "granted") return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushStatus("unsupported");
      return;
    }
    const vapidKey = process.env.NEXT_PUBLIC_JOYHEART_VAPID_PUBLIC_KEY;
    if (!vapidKey) {
      setPushStatus("waiting-config");
      return;
    }
    if (!supabase) { setError("Push notifications are temporarily unavailable."); return; }
    setPushBusy(true);
    setError("");
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error("Please sign in again before enabling device alerts.");
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(vapidKey) as BufferSource,
        });
      }
      // A browser subscription can survive sign-out. If this endpoint is not
      // owned by the current account, rotate it before registering the device.
      const { data: ownedSubscription, error: ownershipError } = await supabase
        .from("member_push_subscriptions")
        .select("id")
        .eq("endpoint", subscription.endpoint)
        .maybeSingle();
      if (ownershipError) throw new Error("Could not verify this device's notification ownership.");
      if (!ownedSubscription) {
        await subscription.unsubscribe();
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(vapidKey) as BufferSource,
        });
      }
      const serialized = subscription.toJSON();
      const endpoint = serialized.endpoint;
      const p256dh = serialized.keys?.p256dh;
      const auth = serialized.keys?.auth;
      if (!endpoint || !p256dh || !auth) throw new Error("The browser did not provide a complete push subscription.");
      const { error: saveError } = await supabase.from("member_push_subscriptions").upsert({
        user_id: userData.user.id,
        endpoint,
        p256dh,
        auth,
      }, { onConflict: "endpoint" });
      if (saveError) throw new Error("Device registration is not available yet. The database migration must be applied first.");
      setPushStatus("registered");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not enable device alerts. Please try again.");
    } finally {
      setPushBusy(false);
    }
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
      <div className="notifications-heading-actions">
        {alertPermission === "default"
          ? <button type="button" className="member-action secondary" onClick={() => void enableAlerts()} disabled={pushBusy}>Turn on alerts</button>
          : alertPermission === "denied"
            ? <span className="notification-permission-status" role="status">Alerts are blocked. Change this site’s notification permission in your browser settings to enable them.</span>
          : alertPermission === "granted"
            ? <button type="button" className="member-action secondary" onClick={() => void enableAlerts()} disabled={pushBusy}>{pushBusy ? "Enabling…" : pushStatus === "registered" ? "Device registered" : "Enable device alerts"}</button>
            : null}
        <button type="button" className="member-action secondary" onClick={() => void markAllRead()} disabled={!items.some((item) => !item.read_at)}>Mark all read</button>
      </div>
    </div>
    {pushStatus === "waiting-config" ? <p className="member-alert" role="status">Browser permission is on. Background delivery is waiting for JoyHeart’s secure push configuration.</p> : null}
    {pushStatus === "registered" ? <p className="notification-permission-status" role="status">This device is registered for push notifications. Delivery will begin once the secure sender is configured.</p> : null}
    {pushStatus === "unsupported" ? <p className="member-alert" role="status">This browser does not support background push notifications.</p> : null}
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
