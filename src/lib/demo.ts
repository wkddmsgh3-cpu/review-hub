import { db, nowIso } from "./db";

const SAMPLES: [string, string, number, string, string | null, string | null][] = [
  ["baemin", "맛있으면짖는개", 5, "국물이 진하고 고기도 많이 들어있어요! 배달도 빨랐습니다 👍", "돼지국밥 특, 공기밥 추가", null],
  ["baemin", "야식러버", 2, "국물이 좀 식어서 왔어요. 맛은 괜찮은데 아쉽네요.", "순대국밥", null],
  ["coupangeats", "김**", 5, "항상 시켜먹는 집이에요. 깍두기가 진짜 맛있어요", "섞어국밥", null],
  ["yogiyo", "점심한끼", 4, "양 많고 맛있어요. 다만 포장이 조금 새서 아쉬웠습니다", "수육백반", null],
  ["ddangyo", "부산사람", 5, "땡겨요 할인 받아서 저렴하게 잘 먹었습니다~", "돼지국밥", "감사합니다! 다음에도 맛있게 준비할게요 😊"],
  ["naver", "dlwjdgns", 5, "매장 깨끗하고 사장님이 친절하세요. 수육 강추합니다", null, null],
  ["coupangeats", "박**", 1, "주문한 메뉴랑 다른 게 왔어요. 전화도 안 받으시네요.", "순대국밥 2인", null],
  ["baemin", "국밥중독", 5, "부추 듬뿍 넣어주셔서 감사해요 재주문 각입니다", "돼지국밥 특", "늘 찾아주셔서 감사합니다!"],
];

export function seedDemo() {
  const stmt = db().prepare(`INSERT OR IGNORE INTO reviews
    (id, platform, ext_id, author, rating, content, menu, created_at, reply, reply_status, demo, fetched_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,1,?)`);
  const now = Date.now();
  SAMPLES.forEach(([p, author, rating, content, menu, reply], i) => {
    const created = new Date(now - i * 7.3 * 3600_000).toISOString();
    stmt.run(`${p}:demo-${i}`, p, `demo-${i}`, author, rating, content, menu, created, reply, reply ? "posted" : "none", nowIso());
  });
}

export function clearDemo() {
  db().prepare("DELETE FROM reviews WHERE demo = 1").run();
}
