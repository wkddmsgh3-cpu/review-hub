export type PlatformId = "baemin" | "yogiyo" | "coupangeats" | "ddangyo" | "naver";

export type PlatformInfo = {
  id: PlatformId;
  name: string;
  short: string;
  color: string;
  /** 사장님 사이트 첫 화면 (로그인 창을 열 때 이동) */
  homeUrl: string;
};

// 주소는 각 플랫폼 '사장님 사이트' 첫 화면이에요. 리뷰 페이지 주소는 가게마다 달라서
// 연결 화면에서 사장님이 직접 리뷰 페이지를 열고 '이 페이지를 리뷰 페이지로 저장'을 누르면 저장돼요.
export const PLATFORMS: PlatformInfo[] = [
  { id: "baemin", name: "배달의민족", short: "배민", color: "#2AC1BC", homeUrl: "https://self.baemin.com/" },
  { id: "yogiyo", name: "요기요", short: "요기요", color: "#FA0050", homeUrl: "https://ceo.yogiyo.co.kr/" },
  { id: "coupangeats", name: "쿠팡이츠", short: "쿠팡", color: "#1A8CFF", homeUrl: "https://store.coupangeats.com/" },
  { id: "ddangyo", name: "땡겨요", short: "땡겨요", color: "#FF6B00", homeUrl: "https://boss.ddangyo.com/" },
  { id: "naver", name: "네이버 스마트플레이스", short: "네이버", color: "#03C75A", homeUrl: "https://nid.naver.com/nidlogin.login?mode=form&url=https%3A%2F%2Fnew.smartplace.naver.com%2F" },
];

export function platform(id: string) {
  return PLATFORMS.find((p) => p.id === id);
}
