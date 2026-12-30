import type { NextConfig } from "next";

/**
 * Image hosts.
 *
 * `hostname: "**"` allowed the optimizer to fetch from any host on the internet,
 * which turns the deployment into an open image proxy — anyone can drive
 * bandwidth and cache storage through it with arbitrary URLs.
 *
 * News images legitimately come from a long tail of publisher CDNs, so rather
 * than enumerating every one, the list is configurable per environment via
 * IMAGE_HOST_ALLOWLIST (comma-separated, wildcards allowed) and defaults to the
 * CDNs used by the sources in core/source_registry.py.
 */
const DEFAULT_IMAGE_HOSTS = [
  "**.bbci.co.uk",
  "**.bbc.co.uk",
  "**.guim.co.uk",
  "**.nytimes.com",
  "**.reuters.com",
  "**.reutersmedia.net",
  "**.apnews.com",
  "**.france24.com",
  "**.aljazeera.com",
  "**.npr.org",
  "**.cnn.com",
  "**.washingtonpost.com",
  "**.ft.com",
  "**.economist.com",
  "**.wsj.net",
  "**.arstechnica.net",
  "**.techcrunch.com",
  "**.theverge.com",
  "**.wired.com",
  "**.nature.com",
  "**.sciencemag.org",
  "**.espncdn.com",
  "**.cloudfront.net",
  "**.akamaized.net",
  "**.wp.com",
  "**.gstatic.com",
];

const imageHosts = (
  process.env.IMAGE_HOST_ALLOWLIST
    ? process.env.IMAGE_HOST_ALLOWLIST.split(",").map((h) => h.trim()).filter(Boolean)
    : DEFAULT_IMAGE_HOSTS
).map((hostname) => ({ protocol: "https" as const, hostname }));

const nextConfig: NextConfig = {
  // Emits a self-contained server bundle for the production Docker image.
  output: "standalone",

  images: {
    remotePatterns: imageHosts,
    // Publisher images change behind stable URLs; a day of caching is plenty.
    minimumCacheTTL: 86400,
    formats: ["image/avif", "image/webp"],
  },

  // Don't advertise the framework version.
  poweredByHeader: false,

  // Guarantee blocking, complete SSR HTML (never streaming B:0/hidden S:0 shells)
  // for search engines, social unfurlers, CLI tools, and AI agent crawlers.
  htmlLimitedBots:
    /Googlebot|Bingbot|Applebot|DuckDuckBot|DuckAssistBot|YandexBot|Baiduspider|Grok|xAI|GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-Web|Anthropic|PerplexityBot|Perplexity-User|Meta-ExternalAgent|Bytespider|Amazonbot|CCBot|Cohere-ai|Twitterbot|facebookexternalhit|LinkedInBot|Slackbot|Discordbot|WhatsApp|TelegramBot|curl|Wget|HTTPie|python-httpx|python-requests/i,

  // The social cards (opengraph-image.tsx) read their fonts from disk with
  // fs, which the bundler cannot trace from an import. Without this, the
  // font files are missing from the deployed function and every card that is
  // rendered on demand — story cards are — fails in production only.
  outputFileTracingIncludes: {
    '/**': ['./assets/og-fonts/**'],
  },

  async headers() {
    const isProd = process.env.NODE_ENV === "production";
    let apiOrigin = "https://ultra-news-emc.koyeb.app";
    if (process.env.NEXT_PUBLIC_API_URL) {
      try {
        apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL).origin;
      } catch {
        // Fall back to default production API origin.
      }
    }
    const connectOrigins = Array.from(
      new Set([
        "'self'",
        apiOrigin,
        "https://ultra-news-emc.koyeb.app",
        "https://vitals.vercel-insights.com",
        "https://va.vercel-scripts.com",
        ...(!isProd ? ["http://localhost:8000", "ws://localhost:3000"] : []),
      ])
    ).join(" ");

    const scriptSrc = [
      "'self'",
      "'unsafe-inline'",
      "https://va.vercel-scripts.com",
      ...(!isProd ? ["'unsafe-eval'"] : []),
    ].join(" ");

    const csp = [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      `connect-src ${connectOrigins}`,
      "media-src 'self' https: data: blob:",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      ...(isProd ? ["upgrade-insecure-requests"] : []),
    ].join("; ");

    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
          {
            key: "Permissions-Policy",
            // microphone=(self), not (): "Ask by voice" needs it, and the
            // empty list disabled the mic for our own pages too — speech
            // recognition failed instantly with "not-allowed". `self` still
            // denies it to any embedded third-party frame.
            value: "camera=(), microphone=(self), geolocation=(), interest-cohort=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
