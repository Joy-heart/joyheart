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

  async function logout() {
    if (!supabase) return;
    setLogoutError("");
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
    ? <><a href="/discover">Discover</a><a href="/matches">Matches</a><a href="/messages">Messages</a><a href="/account">Account</a><button className="nav-logout" type="button" onClick={logout}>Log out</button></>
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
