import type { Metadata, Viewport } from "next";
import "./globals.css";
import Nav from "@/components/Nav";

export const metadata: Metadata = {
  title: "리뷰허브",
  description: "배민·요기요·쿠팡이츠·땡겨요·네이버 리뷰와 네이버 순위를 한 곳에서",
  appleWebApp: { capable: true, title: "리뷰허브", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#257de0",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body className="min-h-dvh">
        <Nav />
        <main className="mx-auto max-w-3xl px-4 pb-28 pt-5 md:pb-12">{children}</main>
      </body>
    </html>
  );
}
