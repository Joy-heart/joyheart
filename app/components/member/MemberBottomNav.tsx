"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const items = [
  { href: "/discover", label: "Discover", icon: "♡" },
  { href: "/explore", label: "Explore", icon: "⌖" },
  { href: "/matches#likes-sent", label: "Likes", icon: "♥" },
  { href: "/matches", label: "Chat", icon: "▤" },
  { href: "/account", label: "Profile", icon: "♙" },
];

export default function MemberBottomNav() {
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [pathname]);

  return (
    <nav className="member-bottom-nav" aria-label="Member navigation">
      {items.map((item) => {
        const targetPath = item.href.split("#")[0];
        const active = pathname === targetPath && (item.label !== "Likes" || hash === "#likes-sent") && (item.label !== "Chat" || hash !== "#likes-sent");
        return (
          <Link key={item.label} href={item.href} className={active ? "is-active" : ""} aria-current={active ? "page" : undefined}>
            <span className="member-bottom-nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
