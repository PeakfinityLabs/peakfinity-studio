import type { Metadata } from "next";
import { Geist, Geist_Mono, Sora } from "next/font/google";
import "./globals.css";

// Applies the theme (see components/app/theme-toggle.tsx) before first paint — no flash.
// Glass is the default; only an explicit Studio pick ("default") or Jarvis opts out.
// A bare "studio" was saved by the old two-way switch, before Glass existed, so it
// falls through to Glass like a first visit.
const themeInitScript = `(function(){var t;try{t=localStorage.getItem("studio-theme")}catch(e){}if(t!=="default")document.documentElement.dataset.theme=t==="jarvis"?"jarvis":"glass"})()`;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Display face for the wordmark, page titles and large numerals.
const sora = Sora({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Peakfinity Studio",
  description: "Internal ad-creative generation for Peakfinity Labs",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the init script may set data-theme before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${sora.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="grain antialiased">{children}</body>
    </html>
  );
}
