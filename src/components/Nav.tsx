"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "홈", icon: "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z" },
  { href: "/reviews", label: "리뷰", icon: "M4 5h16v11H8l-4 4z" },
  { href: "/regulars", label: "단골", icon: "M12 21s-7-4.5-9.5-9A5.5 5.5 0 0112 6a5.5 5.5 0 019.5 6c-2.5 4.5-9.5 9-9.5 9z" },
  { href: "/ranks", label: "순위", icon: "M5 20V10M12 20V4M19 20v-7" },
  { href: "/connections", label: "연결", icon: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" },
  { href: "/settings", label: "설정", icon: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1A1.7 1.7 0 004.6 19.4l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.7 1.7 0 003 13H3a2 2 0 110-4h.1A1.7 1.7 0 004.6 4.6l-.1-.1a2 2 0 112.8-2.8l.1.1A1.7 1.7 0 0011 3V3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1A1.7 1.7 0 0021 11h.1a2 2 0 110 4H21z" },
];

export default function Nav() {
  const path = usePathname();
  // 로그인 화면과 손님용 화면(QR 체크인, 쿠폰, 인쇄용 포스터)에서는 메뉴를 숨겨요
  if (path === "/login" || /^\/(join|coupon|privacy)(\/|$)/.test(path) || path === "/regulars/poster") return null;
  return (
    <nav className="fixed bottom-0 inset-x-0 z-20 border-t border-line bg-card/95 backdrop-blur md:static md:border-t-0 md:border-b">
      <div className="mx-auto flex max-w-3xl justify-around md:justify-start md:gap-1 md:px-4">
        <span className="hidden md:flex items-center pr-6 font-bold">리뷰허브</span>
        {ITEMS.map((it) => {
          const on = it.href === "/" ? path === "/" : path.startsWith(it.href);
          return (
            <Link
              key={it.href}
              href={it.href}
              className={`flex flex-col md:flex-row items-center gap-0.5 md:gap-1.5 px-2 md:px-3 py-2 md:py-3 text-[11px] md:text-sm ${on ? "text-accent font-bold" : "text-ink-2"}`}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="md:w-[18px] md:h-[18px]" aria-hidden>
                <path d={it.icon} />
              </svg>
              {it.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
