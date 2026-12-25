import type { Metadata } from "next";
import MemberBottomNav from "@/app/components/member/MemberBottomNav";
import IncomingCallListener from "@/app/components/messaging/IncomingCallListener";

export const privateRouteMetadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      noarchive: true,
      nosnippet: true,
    },
  },
};

export default function NoIndexLayout({ children }: { children: React.ReactNode }) {
  return <div className="member-route-shell">{children}<IncomingCallListener /><MemberBottomNav /></div>;
}
