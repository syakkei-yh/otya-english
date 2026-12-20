import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Otya English — Active Vocab",
  description:
    "Ankiの学習済み英単語と構文ストックから出題する、ローカル完結型の能動語彙英作文トレーナー",
  icons: {
    icon: "/otya-icon.png",
    apple: "/otya-icon.png",
  },
};

const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Arimo:wght@400;700&family=Gelasio:ital,wght@0,400;0,500;0,700;1,400&family=Instrument+Serif:ital@0;1&family=Noto+Sans+JP:wght@400;500;700&display=swap";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja" className="h-full antialiased">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          id="otya-google-fonts"
          href={GOOGLE_FONTS_URL}
          rel="stylesheet"
          media="print"
        />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "var l=document.getElementById('otya-google-fonts');if(l){if(l.sheet)l.media='all';else l.addEventListener('load',function(){l.media='all';});}",
          }}
        />
        <noscript>
          <link href={GOOGLE_FONTS_URL} rel="stylesheet" />
        </noscript>
      </head>
      <body className="min-h-full bg-[#f4f0e9] text-[#323325] flex flex-col selection:bg-[#f3eba8] selection:text-[#323325]">
        {children}
      </body>
    </html>
  );
}
