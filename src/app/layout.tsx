import type { Metadata } from "next";
import { Rubik } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import Providers from "./providers";

// Four weights, matching the four roles in DESIGN.md §2.2 — 300/800/900 were
// dropped once the weight-role rollout left zero `font-black` in src/ (§2.3
// made that the precondition, because dropping 900 while call sites still ask
// for it makes the browser synthesise a worse-looking bold). This halves the
// font payload: 4 weights x 2 subsets instead of 7 x 2.
const rubik = Rubik({
  subsets: ["hebrew", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-rubik",
  display: "swap",
});

export const metadata: Metadata = {
  title: 'המפקד - מערכת פיקוד פלוגתית טקטית',
  description: 'מערכת פיקוד ובקרה פלוגתית מתקדמת (Pluga Command System) המרכזת משימות, פערים, לוגיסטיקה, לו״ז וסד״כ בזמן אמת.',
  manifest: '/manifest.json',
  // iOS ignores SVG icons entirely: without a PNG apple-touch-icon,
  // "Add to Home Screen" uses a screenshot of the page as the icon.
  icons: {
    icon: [
      { url: '/icon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'המפקד',
    // iOS reads this once, when the icon is added, so changing it would not
    // reach phones that already have the app. See `viewport` below.
    statusBarStyle: 'black-translucent',
  },
};

export const viewport = {
  themeColor: '#1F7A2E',
  // No viewportFit: 'cover' on purpose. With it, an installed app paints under
  // the iPhone status bar, and iOS lays its own blur over the top ~106px of
  // the page, header included; no CSS of ours removes it (measured 25.12.2026,
  // iOS 27.2). Without it the page starts below the status bar and iOS fills
  // that strip with the page background, which globals.css matches to the
  // header. Installed apps pick this up without re-adding the icon.
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="he"
      dir="rtl"
      className={`h-full antialiased ${rubik.variable}`}
      // The pre-paint script below stamps data-theme/data-contrast/color-scheme
      // onto this element before React hydrates, so the server HTML and the
      // client DOM deliberately differ here. Without this, every page logs a
      // hydration-mismatch error. Scoped to <html>'s own attributes only.
      suppressHydrationWarning>
      {/*
        Apply the saved theme BEFORE first paint.

        ThemeToggle/ContrastToggle set these attributes in a useEffect, i.e.
        after hydration, so every load painted light and then flipped. That
        caused two real problems: a light flash on each load, and — inside the
        bottom nav's backdrop-filter containing block — Chrome not re-resolving
        custom properties on the flip, leaving those labels on the light-mode
        ink over a dark bar (~3.1:1). Setting the attributes here means the
        first paint is already correct and there is no flip to miss. The
        toggles still own runtime changes.

        next/script with beforeInteractive rather than a raw <script>: React
        warns that script tags inside components are not executed on client
        render, and this is the API Next provides for exactly this case.
      */}
      <head>
        <Script id="theme-preload" strategy="beforeInteractive">
          {`(function(){try{var d=document.documentElement;if(navigator.standalone===true){d.dataset.installed='ios';}var t=localStorage.getItem('pluga_theme')==='dark'?'dark':'light';d.dataset.theme=t;d.style.colorScheme=t;if(localStorage.getItem('pluga_contrast')==='high'){d.dataset.contrast='high';}}catch(e){}})();`}
        </Script>
      </head>
      <body className="min-h-full flex flex-col bg-tactical-bg text-[var(--text-primary)] selection:bg-cyan-200 selection:text-[var(--text-primary)]">
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}
