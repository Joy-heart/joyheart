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

export function getActiveMemberNavigationItem(pathname: string | null, hash: string): string | null {\n  if (pathname === "/discover") return "Discover";\n  if (pathname === "/explore") return "Explore";\n  if (pathname === "/account") return "Profile";\n  if (pathname === "/matches") return hash === "#likes-sent" ? "Likes" : "Chat";\n  if (pathname === "/messages" || pathname?.startsWith("/messages/")) return "Chat";\n  return null;\n}\n\nexport default function MemberBottomNav() {
  const pathname = usePathname();
  const [hash, setHash] = useState("");

  useEffect(() => {
    const updateLocation = () => setHash(window.location.hash);
    updateLocation();
    window.addEventListener("hashchange", updateLocation);
    window.addEventListener("popstate", updateLocation);
    window.addEventListener("pageshow", updateLocation);
    return () => {
      window.removeEventListener("hashchange", updateLocation);
      window.removeEventListener("popstate", updateLocation);
      window.removeEventListener("pageshow", updateLocation);
    };
  }, [pathname]);

  const isLikesRoute = pathname === "/matches" && hash === "#likes-sent";
  const isChatRoute =
    (pathname === "/matches" && !isLikesRoute) ||
    pathname === "/messages" ||
    pathname.startsWith("/messages/");

  return (
    <nav className="member-bottom-nav" aria-label="Member navigation">
      {items.map((item) => {
        const active =
          (item.label === "Discover" && pathname === "/discover") ||
          (item.label === "Explore" && pathname === "/explore") ||
          (item.label === "Likes" && isLikesRoute) ||
          (item.label === "Chat" && isChatRoute) ||
          (item.label === "Profile" && pathname === "/account");

        return (
          <Link
            key={item.label}
            href={item.href}
            className={active ? "is-active" : ""}
            aria-current={active ? "page" : undefined}
          >
            <span className="member-bottom-nav-icon" aria-hidden="true">
              {item.icon}
            </span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
