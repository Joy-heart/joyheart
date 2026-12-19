import NoIndexLayout, { privateRouteMetadata } from "@/app/components/public/NoIndexLayout";

export const metadata = privateRouteMetadata;

export default function MessagesLayout({ children }: { children: React.ReactNode }) {
  return <div className="inbox-route-shell"><NoIndexLayout>{children}</NoIndexLayout></div>;
}
