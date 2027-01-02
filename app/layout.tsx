import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { Inter, Playfair_Display } from "next/font/google";
import "./globals.css";
import { cld } from "@/lib/img";
import Providers from "./providers";
import { getSettings } from "@/lib/settings";
import { SpeedInsights } from "@vercel/speed-insights/next";

const sans = Inter({ subsets: ["latin"], display: "swap", variable: "--font-sans" });
const serif = Playfair_Display({ subsets: ["latin"], display: "swap", weight: ["500", "600", "700"], variable: "--font-serif" });

// Settings live in the database, so render pages on request instead of at build time.
export const dynamic = "force-dynamic";

function safeMetadataBase(siteUrl: string): URL {
  try {
    return new URL(siteUrl);
  } catch {
    return new URL("http://localhost:3000");
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSettings();
  const title = s.metaTitle || s.siteName;
  return {
    metadataBase: safeMetadataBase(s.siteUrl),
    title: { default: title, template: `%s | ${s.siteName}` },
    description: s.metaDescription,
    keywords: s.metaKeywords.split(",").map((k) => k.trim()).filter(Boolean),
    icons: s.faviconUrl ? { icon: cld(s.faviconUrl, 64), apple: cld(s.faviconUrl, 180) } : undefined,
    robots: s.allowIndexing ? undefined : { index: false, follow: false },
    verification: s.searchConsoleCode ? { google: s.searchConsoleCode } : undefined,
    openGraph: {
      title,
      description: s.metaDescription,
      siteName: s.siteName,
      images: s.ogImageUrl ? [s.ogImageUrl] : [],
    },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const s = await getSettings();
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable}`}>
      <body
        style={
          {
            "--primary": s.primaryColor,
            "--secondary": s.secondaryColor,
            "--accent": s.accentColor,
            "--bg": s.backgroundColor,
            "--surface": s.surfaceColor,
            // Keep the faint secondary surface a step off the chosen surface
            // colour, resolved here on <body> so it tracks the override.
            "--surface-2": "color-mix(in oklab, var(--surface) 96%, var(--ink))",
            "--ink": s.textColor,
            "--line": s.borderColor,
            // Softer text + stronger border shades derived from the chosen
            // text/border colours (resolved on <body> so they track overrides).
            "--ink-soft": "color-mix(in oklab, var(--ink) 71%, var(--surface))",
            "--muted": "color-mix(in oklab, var(--ink) 58%, var(--surface))",
            "--line-strong": "color-mix(in oklab, var(--line) 93%, var(--ink))",
          } as CSSProperties
        }
      >
        {/* Open the connection to the image CDN early so the LCP image can
            start downloading sooner (resource hints only — no SEO/meta change). */}
        <link rel="preconnect" href="https://res.cloudinary.com" />
        <link rel="dns-prefetch" href="https://res.cloudinary.com" />
        <Providers>{children}</Providers>
        <SpeedInsights />
      </body>
    </html>
  );
}
