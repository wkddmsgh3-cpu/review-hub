"use client";
import { useCallback, useEffect, useState } from "react";
import { api, timeAgo, type Review } from "@/lib/client";
import { PageTitle, PlatformBadge, Stars, Toast } from "@/components/ui";
import { PLATFORMS, platform } from "@/lib/platforms/meta";

type Resp = { reviews: Review[]; demo: number };

export default function ReviewsPage() {
  const [platformF, setPlatformF] = useState("all");
  const [status, setStatus] = useState("unanswered");
  const [low, setLow] = useState(false);
  const [q, setQ] = useState("");
  const [qInput, setQInput] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);
  const [data, setData] = useState<Resp | null>(null);
  const [templates, setTemplates] = useState<string[]>([]);
  const [reviewUrls, setReviewUrls] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const load = useCallback(() => {
    const sp = new URLSearchParams({ platform: platformF, status, rating: low ? "low" : "", q });
    api<Resp>(`/api/reviews?${sp}`).then(setData).catch((e) => setToast(e.message));
  }, [platformF, status, low, q]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    api<Record<string, string>>("/api/settings").then((s) => {
      setTemplates(JSON.parse(s.templates || "[]"));
      setReviewUrls(Object.fromEntries(PLATFORMS.map((p) => [p.id, s[`reviewUrl_${p.id}`] || ""])));
    });
  }, []);

  async function demo(on: boolean) {
    await api("/api/demo", { method: on ? "POST" : "DELETE" });
    load();
  }

  return (
    <div>
      <PageTitle title="리뷰" sub="5개 플랫폼 리뷰를 한 곳에서" />

      {data && data.demo > 0 && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">
          <span>지금 보이는 리뷰 중 일부는 화면 확인용 샘플이에요.</span>
          <button className="font-semibold underline" onClick={() => demo(false)}>샘플 지우기</button>
        </div>
      )}

      <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
        <button className="chip" data-on={platformF === "all"} onClick={() => setPlatformF("all")}>전체</button>
        {PLATFORMS.map((p) => (
          <button key={p.id} className="chip" data-on={platformF === p.id} onClick={() => setPlatformF(p.id)}>{p.short}</button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[["unanswered", "미답변"], ["answered", "답변 완료"], ["all", "모두"]].map(([v, l]) => (
          <button key={v} className="chip" data-on={status === v} onClick={() => setStatus(v)}>{l}</button>
        ))}
        <button className="chip" data-on={low} onClick={() => setLow(!low)}>별점 3점 이하</button>
        <input className="input !w-40 !py-1.5 text-sm" placeholder="검색 (내용·메뉴)" value={qInput} onChange={(e) => setQInput(e.target.value)} />
      </div>

      {!data ? (
        <p className="text-ink-2">불러오는 중…</p>
      ) : data.reviews.length === 0 ? (
        <div className="card p-6 text-center text-sm text-ink-2 space-y-3">
          <p>{status === "unanswered" ? "답글을 기다리는 리뷰가 없어요 👏" : "리뷰가 없어요."}</p>
          {data.demo === 0 && (
            <p>
              아직 플랫폼을 연결하지 않았다면 <a className="text-accent" href="/connections">연결</a>에서 로그인해주세요.
              <br />
              <button className="mt-2 text-accent underline" onClick={() => demo(true)}>샘플 리뷰로 화면 미리보기</button>
            </p>
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {data.reviews.map((r) => (
            <ReviewCard key={r.id} r={r} templates={templates} ownerUrl={reviewUrls[r.platform] || platform(r.platform)?.ownerUrl || ""} onChange={load} onToast={setToast} />
          ))}
        </ul>
      )}
      <Toast msg={toast} onDone={clearToast} />
    </div>
  );
}

function ReviewCard({
  r,
  templates,
  ownerUrl,
  onChange,
  onToast,
}: {
  r: Review;
  templates: string[];
  ownerUrl: string;
  onChange: () => void;
  onToast: (m: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(r.draft ?? "");
  const [busy, setBusy] = useState(false);
  const answered = r.reply_status === "posted";

  const fill = (t: string) => setText(t.replaceAll("{닉네임}", r.author || "고객"));

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    try {
      await api(`/api/reviews/${encodeURIComponent(r.id)}`, { method: "POST", json: { action, text, ...extra } });
      return true;
    } catch (e) {
      onToast((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  /**
   * 답글을 복사하고 사장님 폰에서 플랫폼 사장님 화면을 바로 열어요.
   * 아이폰은 버튼을 누른 그 순간에만 복사·새 창을 허용해서, 기다리는 작업(저장)은 그 뒤에 해요.
   */
  function copyAndOpenApp() {
    if (!text.trim()) return onToast("답글을 먼저 작성해주세요");
    try {
      navigator.clipboard?.writeText(text).catch(() => {});
    } catch {}
    if (ownerUrl) window.open(ownerUrl, "_blank", "noopener");
    onToast("답글을 복사했어요. 열린 화면에서 리뷰를 찾아 붙여넣고 등록한 뒤, 여기서 '등록했어요'를 눌러주세요");
    void act("save-draft");
  }

  async function copyOnly() {
    if (!text.trim()) return onToast("답글을 먼저 작성해주세요");
    await navigator.clipboard?.writeText(text).catch(() => {});
    await act("save-draft");
    onToast("답글을 복사했어요. 사장님 앱에서 붙여넣어 주세요");
  }

  async function markPosted() {
    if (!text.trim()) return onToast("등록한 답글 내용을 입력해주세요");
    if (await act("mark-posted")) {
      onToast("답변 완료로 표시했어요");
      onChange();
    }
  }

  return (
    <li className="card p-4">
      <div className="flex items-center gap-2">
        <PlatformBadge id={r.platform} />
        <Stars value={r.rating} />
        {r.demo ? <span className="rounded bg-amber-100 px-1.5 text-[11px] text-amber-900">샘플</span> : null}
        <span className="ml-auto text-xs text-ink-2">{timeAgo(r.created_at)}</span>
      </div>
      <p className="mt-2 text-sm font-semibold">{r.author || "익명"}</p>
      {r.menu && <p className="text-xs text-ink-2">{r.menu}</p>}
      <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed">{r.content || <span className="text-ink-2">(내용 없이 별점만 남긴 리뷰)</span>}</p>

      {answered && r.reply && (
        <div className="mt-3 rounded-xl bg-bg p-3 text-sm">
          <p className="mb-0.5 text-xs font-semibold text-ink-2">사장님 답글</p>
          <p className="whitespace-pre-wrap">{r.reply}</p>
        </div>
      )}

      {!answered && !open && (
        <button className="btn btn-primary mt-3 w-full" onClick={() => setOpen(true)}>
          {r.draft ? "작성 중인 답글 이어쓰기" : "답글 쓰기"}
        </button>
      )}

      {!answered && open && (
        <div className="mt-3 space-y-2">
          {templates.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {templates.map((t, i) => (
                <button key={i} className="chip max-w-[220px] truncate" onClick={() => fill(t)} title={t}>
                  {t.replace(/^\{닉네임\}님?,?\s*/, "").slice(0, 16)}…
                </button>
              ))}
            </div>
          )}
          <textarea
            className="input min-h-28"
            placeholder="답글을 입력하세요"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text !== (r.draft ?? "") && act("save-draft")}
          />
          <p className="text-right text-xs text-ink-2">{text.length}자</p>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn" disabled={busy} onClick={copyOnly}>복사하기</button>
            <button className="btn" disabled={busy} onClick={copyAndOpenApp}>복사 + {platform(r.platform)?.short} 사장님 열기</button>
          </div>
          <button className="btn btn-primary w-full" disabled={busy} onClick={markPosted}>등록했어요 (답변 완료로 표시)</button>
        </div>
      )}
    </li>
  );
}
