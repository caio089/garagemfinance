import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Outfit, JetBrains_Mono } from "next/font/google";
import { SiteShell } from "@/components/layout/site-shell";
import { AuthProvider } from "@/components/auth/auth-provider";
import "./globals.css";

const outfit = Outfit({
  variable: "--font-sans",
  subsets: ["latin"],
});

const outfitHeading = Outfit({
  variable: "--font-heading",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Garagem Finance",
  description:
    "Sistema financeiro para controle de caixa do lava-jato Garagem Federal",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#1a1612",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${outfit.variable} ${outfitHeading.variable} ${jetbrainsMono.variable} dark h-full`}
    >
      <Script id="filagaragem-trailing-slash" strategy="beforeInteractive">
        {`if (location.pathname === "/filagaragem") location.replace("/filagaragem/" + location.search + location.hash);`}
      </Script>
      <body className="ambient-bg min-h-full font-sans text-foreground antialiased">
        <AuthProvider>
          <SiteShell>{children}</SiteShell>
        </AuthProvider>
      </body>
    </html>
  );
}
