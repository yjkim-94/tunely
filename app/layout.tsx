import type { Metadata, Viewport } from "next";
import "./globals.css";
import { DEFAULT_LOOK, EARLY_LOOK_SCRIPT } from "./look-config";
export const metadata: Metadata = {
  title: "Tunely · 나만의 음악",
  description: "찾고, 담고, 어디서나 들어요.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Tunely" },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f4f4f2",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="ko"
      data-theme={DEFAULT_LOOK.theme}
      suppressHydrationWarning
    >
      <head>
        {/* Applies the saved 꾸미기 settings before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_LOOK_SCRIPT }} />
      </head>
      <body>
        {/* Refraction for the liquid-glass surfaces (DESIGN.md, glass.css). */}
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
          <defs>
            <filter id="tunely-refract" x="0" y="0" width="100%" height="100%">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.009 0.013"
                numOctaves={2}
                seed={11}
              />
              <feGaussianBlur stdDeviation={3} />
              <feDisplacementMap
                in="SourceGraphic"
                scale={30}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
        {children}
      </body>
    </html>
  );
}
