"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getActiveMemberNavigationItem } from "@/app/components/member/member-navigation";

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

  const activeItem = getActiveMemberNavigationItem(pathname, hash);

  return (
    <nav className="member-bottom-nav" aria-label="Member navigation">
      {items.map((item) => {
        const active = item.label === activeItem;
        return (
          <Link
            key={item.label}
            href={item.href}
            className={active ? "is-active" : ""}
            aria-current={active ? "page" : undefined}
            onClick={() => setHash(item.href.includes("#") ? "#likes-sent" : "")}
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
