import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono } from "next/font/google";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { ThemeProvider } from "@/components/ThemeProvider";
import { EvidenceLensProvider } from "@/components/EvidenceLensProvider";
import { ReactQueryProvider } from "@/components/ReactQueryProvider";
import { AskProvider } from "@/components/AskProvider";
import ChunkErrorGuard from "@/components/ChunkErrorGuard";
import EditorialPreloader from "@/components/EditorialPreloader";
import SmoothScroll from "@/components/SmoothScroll";
import EditorialCursor from "@/components/EditorialCursor";
import RouteTransition from "@/components/RouteTransition";
import { BROWSER_API_URL } from "@/lib/api";
import {
  IS_INDEXABLE,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
  absoluteUrl,
} from "@/lib/site";

// The API origin: feeds live there, and every client-side fetch goes there, so
// the browser is told to open the connection early.
const API_ORIGIN = BROWSER_API_URL.replace(/\/+$/, "");

// Typography — two cohesive self-hosted families via next/font.
//   display & body  Satoshi Variable (300..900, normal + italic): Swiss
//                   neo-grotesque for leads, section heads, and UI prose
//   data            IBM Plex Mono: counts, timestamps, machine-verified facts
const satoshi = localFont({
  src: [
    {
      path: "../assets/fonts/Satoshi-Variable.woff2",
      weight: "300 900",
      style: "normal",
    },
    {
      path: "../assets/fonts/Satoshi-VariableItalic.woff2",
      weight: "300 900",
      style: "italic",
    },
  ],
  variable: "--font-satoshi",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  // Every absolute URL in the app resolves from here. See lib/site.ts for why
  // this stopped being three separate, disagreeing constants.
  metadataBase: new URL(SITE_URL),
  title: {
    template: "%s | Ultra News",
    default: "Ultra News — corroborated news, by the numbers",
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "news aggregator",
    "story clustering",
    "corroborated news",
    "independent sources",
    "media bias comparison",
    "news verification",
    "ultra news",
  ],
  authors: [{ name: "Emmanuel Richard Moghalu", url: "https://github.com/emmanuelrichard01" }],
  creator: "Emmanuel Richard Moghalu",
  publisher: SITE_NAME,
  // The canonical for every other route is set by that route; this covers the
  // home page and gives the rest a base to resolve against.
  alternates: {
    canonical: "/",
    // Real feeds, one per edition. This pointed at "/rss" — the HTML Sources
    // page — so a feed reader or crawler following the site's advertised feed
    // got a web page instead.
    types: {
      "application/rss+xml": [
        { url: `${API_ORIGIN}/api/v1/feeds/wire.xml`, title: "Ultra News — The Wire" },
        { url: `${API_ORIGIN}/api/v1/feeds/developing.xml`, title: "Ultra News — Developing" },
        { url: `${API_ORIGIN}/api/v1/feeds/record.xml`, title: "Ultra News — The Record" },
        { url: `${API_ORIGIN}/api/v1/feeds/briefing-audio.xml`, title: "Ultra News — The Daily Briefing (Podcast)" },
      ],
    },
  },
  category: "news",
  referrer: "strict-origin-when-cross-origin",
  formatDetection: { telephone: false, email: false, address: false },
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: "black-translucent" },
  // Search-console ownership, from the environment so each deployment can
  // verify itself without a code change. Absent variables emit nothing.
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION
      ? { "msvalidate.01": process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION }
      : undefined,
  },
  // Previews and branch deployments must not be indexed — they would compete
  // with production for the same content. See IS_INDEXABLE.
  robots: IS_INDEXABLE
    ? {
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          "max-image-preview": "large",
          "max-snippet": -1,
          "max-video-preview": -1,
        },
      }
    : { index: false, follow: false },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "Ultra News — corroborated news, by the numbers",
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "Ultra News — corroborated news, by the numbers",
    description: SITE_DESCRIPTION,
    creator: "@emmanuelrichard01",
  },
  // The manifest comes from app/manifest.ts, which Next links automatically.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
};

/**
 * Theme colour follows the composition rather than a single hex.
 *
 * The manifest can only carry one, so the browser chrome matched the paper
 * ground in both themes and looked wrong against the dark one.
 */
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f8f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0e10" },
  ],
  colorScheme: "light dark",
  // Lets the page draw under the notch and home indicator; the fixed Ask
  // button and the Ask sheet pad themselves with env(safe-area-inset-*).
  viewportFit: "cover",
};

/**
 * Site-level structured data.
 *
 * Two graphs, both true of every page:
 *
 *   Organization  who publishes this, with the logo that already exists in
 *                 /public/images. Without it a search engine has no entity to
 *                 attach the site to and picks whatever it can infer.
 *   WebSite       enables the sitelinks search box, and `isAccessibleForFree`
 *                 states plainly that nothing here is paywalled.
 *
 * Deliberately NOT claiming `NewsMediaOrganization`: Ultra News does not report
 * anything. It indexes and measures other newsrooms' work, links out, and says
 * so in its own footer — declaring itself a news publisher in structured data
 * would contradict that on the one surface nobody reads but every crawler does.
 */
const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': absoluteUrl('/#organization'),
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      logo: {
        '@type': 'ImageObject',
        url: absoluteUrl('/images/logo-light-mode.png'),
        width: 512,
        height: 512,
      },
      sameAs: ['https://github.com/emmanuelrichard01/ULTRA-NEWS'],
    },
    {
      '@type': 'WebSite',
      '@id': absoluteUrl('/#website'),
      url: SITE_URL,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      publisher: { '@id': absoluteUrl('/#organization') },
      inLanguage: 'en',
      isAccessibleForFree: true,
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        {/* Warm the API connection (DNS, TCP, TLS) before the first client
            fetch — Ask, the topic browser, pagination. */}
        <link rel="preconnect" href={API_ORIGIN} crossOrigin="anonymous" />
        <link rel="dns-prefetch" href={API_ORIGIN} />
        {/* Pre-paint session intro gate: flags first-visit sessions before
            hydration so EditorialPreloader renders with zero content flash,
            while repeat visits and reduced-motion users pay 0ms delay. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;if(!sessionStorage.getItem('ultranews:intro:v1')){document.documentElement.dataset.intro='pending';}}catch(e){}})();`,
          }}
        />
        {/* Emitted only where it can be crawled. A preview deployment
            advertising itself as the Ultra News organisation is a duplicate
            entity, not a bonus. */}
        {IS_INDEXABLE && (
          <script
            type="application/ld+json"
            // The payload is a literal defined above — no user or API content
            // reaches it, so there is nothing here to escape.
            dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
          />
        )}
      </head>
      {/* min-h-full, never h-full. A sticky element sticks only within its
          parent, and with body pinned to exactly one viewport the section bar
          scrolled away after the first screen — leaving the story page's
          fixed bar floating under an empty gap. */}
      <body
        className={`${satoshi.variable} ${ibmPlexMono.variable} antialiased min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)]`}
        style={{ fontFamily: "var(--font-satoshi), system-ui, sans-serif" }}
        suppressHydrationWarning
      >
        <ChunkErrorGuard />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <EvidenceLensProvider>
            <ReactQueryProvider>
              {/*
                AskProvider owns the one Ask dialog and the one ⌘K listener, so
                both work on every route rather than only the four that render
                FeedPage. See the component for what that was costing.
              */}
              <AskProvider>
                <EditorialPreloader />
                <SmoothScroll />
                <EditorialCursor />
                {/* Skip link — the nav carries editions, topics and Ask, which is
                    a lot to tab past on every page. */}
                <a
                  href="#main"
                  className="text-body-sm sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-[var(--radius-chip)] focus:bg-[var(--foreground)] focus:px-4 focus:py-2 focus:text-[var(--background)]"
                >
                  Skip to content
                </a>
                <Navbar />
                {/* Pages set their own max-width — the feed reads at 6xl, articles
                    and the story page at 3xl for a comfortable measure. A single
                    7xl wrapper here forced every page to the widest one. */}
                <main
                  id="main"
                  className="w-full min-w-0 max-w-full flex-grow overflow-x-clip px-4 pb-10 pt-5 sm:px-6 sm:pb-14 sm:pt-7"
                >
                  <RouteTransition>{children}</RouteTransition>
                </main>
                <Footer />
              </AskProvider>
            </ReactQueryProvider>
          </EvidenceLensProvider>
        </ThemeProvider>
        <Analytics />
      </body>
    </html>
  );
}
