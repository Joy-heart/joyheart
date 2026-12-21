"use client";

import { useEffect, useState } from "react";
import { signOutCurrentAccount } from "@/app/lib/auth/staff-sign-out";
import { supabase } from "@/app/lib/supabase/client";

const navigation = [
  { label: "Home", href: "/" },
  { label: "About", href: "/about" },
  { label: "How it works", href: "/how-it-works" },
  { label: "Services", href: "/services" },
  { label: "Discover", href: "/discover" },
  { label: "Membership", href: "/membership" },
  { label: "Safety", href: "/safety" },
  { label: "Blog", href: "/blog" },
  { label: "Contact", href: "/contact" },
];

const INSTALL_REQUEST_EVENT = "joyheart:pwa-install-request";
const INSTALL_STATUS_EVENT = "joyheart:pwa-install-status";

export default function SiteHeader() {
  const [signedIn, setSignedIn] = useState(false);
  const [ready, setReady] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [isInstalled, setIsInstalled] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    const onInstallStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ installed: boolean }>).detail;
      setIsInstalled(Boolean(detail?.installed));
    };
    setIsInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    window.addEventListener(INSTALL_STATUS_EVENT, onInstallStatus);
    if (!supabase) {
      setReady(true);
    } else {
      let active = true;
      void supabase.auth.getUser().then(({ data, error }) => {
        if (active) { setSignedIn(Boolean(data.user && !error)); setReady(true); }
      });
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) { setSignedIn(Boolean(session)); setReady(true); }
      });
      return () => {
        active = false;
        subscription.unsubscribe();
        window.removeEventListener(INSTALL_STATUS_EVENT, onInstallStatus);
      };
    }
    return () => window.removeEventListener(INSTALL_STATUS_EVENT, onInstallStatus);
  }, []);

  useEffect(() => {
    if (!signedIn || !supabase) { setUnreadNotifications(0); return; }
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const refresh = async (userId: string) => {
      const { count, error } = await supabase.from("member_notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .is("read_at", null);
      if (active && !error) setUnreadNotifications(count ?? 0);
    };
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!active || error || !data.user) return;
      const userId = data.user.id;
      void refresh(userId);
      channel = supabase.channel("joyheart-header-notifications-" + userId)
        .on("postgres_changes", {
          event: "*", schema: "public", table: "member_notifications",
          filter: "recipient_id=eq." + userId,
        }, (payload) => {
          void refresh(userId);
          if (payload.eventType === "INSERT" && document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
            const row = payload.new as { id?: string; conversation_id?: string; title?: string };
            if (row.id && row.conversation_id) {
              void navigator.serviceWorker?.ready.then((registration) => registration.showNotification("JoyHeart", {
                body: "You have a new message.",
                icon: "/pwa-192.png",
                badge: "/pwa-192.png",
                tag: "joyheart-message-" + row.id,
                data: { url: "/messages/" + row.conversation_id },
              }));
            }
          }
        })
        .subscribe();
    });
    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [signedIn]);

  async function logout() {
    if (!supabase) return;
    setLogoutError("");
    // Remove this account's server-side push endpoint before invalidating its
    // session, otherwise this browser could keep receiving private alerts.
    if ("serviceWorker" in navigator && "PushManager" in window) {
      try {
        const registration = await navigator.serviceWorker.ready;
        const pushSubscription = await registration.pushManager.getSubscription();
        if (pushSubscription) {
          const { error: deleteError } = await supabase
            .from("member_push_subscriptions")
            .delete()
            .eq("endpoint", pushSubscription.endpoint);
          let browserUnsubscribed = false;
          try { browserUnsubscribed = await pushSubscription.unsubscribe(); } catch { /* handled below */ }
          // Either removing the server row or invalidating the browser endpoint
          // is sufficient to stop future delivery. Require at least one.
          if (deleteError && !browserUnsubscribed) {
            setLogoutError("We could not safely disable this device's message alerts. Please try again.");
            return;
          }
        }
      } catch {
        setLogoutError("We could not safely disable this device's message alerts. Please try again.");
        return;
      }
    }
    const result = await signOutCurrentAccount(supabase, "account");
    if (!result.ok) { setLogoutError(result.message); return; }
    window.location.assign("/");
  }

  function requestInstall() {
    window.dispatchEvent(new Event(INSTALL_REQUEST_EVENT));
  }

  const installAction = !isInstalled
    ? <button className="pwa-header-install" type="button" onClick={requestInstall}>＋ Install app</button>
    : null;

  const memberLinks = signedIn
    ? <><a className="notification-nav-link" href="/notifications" aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"}>♡ Notifications{unreadNotifications > 0 ? <span className="notification-nav-count">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span> : null}</a><a href="/discover">Discover</a><a href="/matches">Matches</a><a href="/messages">Messages</a><a href="/account">Account</a><button className="nav-logout" type="button" onClick={logout}>Log out</button></>
    : <><a href="/login">Log in</a><a className="button button-primary" href="/signup">Join JoyHeart</a></>;

  return (
    <header className="site-header">
      <a className="brand" href="/" aria-label="JoyHeart home">
        <img className="brand-logo" src="/joyheart-mark.svg" alt="" width="42" height="42" aria-hidden="true" />
        <span>JoyHeart</span>
      </a>
      <nav className="nav-links" aria-label="Main navigation">
        {navigation.map((item) => <a href={item.href} key={item.label}>{item.label}</a>)}
      </nav>
      <div className="nav-actions" aria-live="polite">
        {installAction}
        {!ready ? <span className="auth-muted"> </span> : memberLinks}
      </div>
      {!isInstalled && <button className="pwa-header-install mobile-header-install" type="button" onClick={requestInstall}>＋ Install</button>}
      <details className="mobile-nav">
        <summary aria-label="Open navigation menu"><span aria-hidden="true">☰</span></summary>
        <nav className="mobile-nav-panel" aria-label="Mobile navigation">
          {installAction}
          {navigation.map((item) => <a href={item.href} key={item.label}>{item.label}</a>)}
          {!ready ? null : memberLinks}
        </nav>
      </details>
      {logoutError && <p className="auth-message auth-message-error" role="alert">{logoutError}</p>}
    </header>
  );
}
