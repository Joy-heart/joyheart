import type { Metadata, Viewport } from "next";
import SiteFooter from "./components/SiteFooter";
import SiteHeader from "./components/SiteHeader";
import ConsentManager from "./components/public/ConsentManager";
import PWARegister from "./components/PWARegister";
import "./globals.css";
import "./components/public/resources.css";

const siteUrl = "https://joyheart.app";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#641d3b",
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "JoyHeart | Global Dating and Meaningful Connections",
    template: "%s | JoyHeart",
  },
  description:
    "Discover worldwide dating with JoyHeart. Meet singles, make meaningful connections and explore opportunities for love across countries and cultures.",
  applicationName: "JoyHeart",
  appleWebApp: {
    capable: true,
    title: "JoyHeart",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/pwa-192.png", sizes: "192x192", type: "image/png" },
      { url: "/pwa-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon-32.png",
    apple: "/apple-touch-icon.png",
  },
  keywords: [
    "JoyHeart",
    "global dating",
    "international dating",
    "meet singles worldwide",
    "meaningful relationships",
    "online dating",
  ],
  openGraph: {
    type: "website",
    siteName: "JoyHeart",
    title: "JoyHeart | Global Dating and Meaningful Connections",
    description:
      "Meet people from different countries and backgrounds, start conversations and explore meaningful connections with JoyHeart.",
    url: siteUrl,
  },
  twitter: {
    card: "summary",
    title: "JoyHeart | Global Dating and Meaningful Connections",
    description:
      "Meet people from different countries and backgrounds, start conversations and explore meaningful connections with JoyHeart.",
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "JoyHeart",
      url: siteUrl,
      logo: {
        "@type": "ImageObject",
        url: `${siteUrl}/pwa-512.png`,
      },
      description:
        "JoyHeart is an international dating and matchmaking platform focused on genuine connections, trust, safety and meaningful relationships.",
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: siteUrl,
      name: "JoyHeart",
      publisher: { "@id": `${siteUrl}/#organization` },
      inLanguage: "en",
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <SiteHeader />
        <main>{children}</main>
        <SiteFooter />
        <ConsentManager />
        <PWARegister />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
      </body>
    </html>
  );
}
