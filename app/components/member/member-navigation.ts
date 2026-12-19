export function getActiveMemberNavigationItem(pathname: string | null, hash: string): string | null {
  if (pathname === "/discover") return "Discover";
  if (pathname === "/explore") return "Explore";
  if (pathname === "/account") return "Profile";
  if (pathname === "/matches") return hash === "#likes-sent" ? "Likes" : "Chat";
  if (pathname === "/messages" || pathname?.startsWith("/messages/")) return "Chat";
  return null;
}
