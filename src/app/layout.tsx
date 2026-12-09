import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gambit — Explore Limitless Markets",
  description:
    "Explore open prediction markets on Limitless. Compare prices, read the settlement rules, and ask Gambit what they mean.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Outfit:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="noise">{children}</body>
    </html>
  );
}
