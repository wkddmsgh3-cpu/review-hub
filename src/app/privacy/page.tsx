"use client";
import { useEffect, useState } from "react";

type Info = { storeName: string; address: string; privacyOwner: string; privacyContact: string; privacyHosting: string };

const EFFECTIVE = "2026년 12월 16일";

function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-6 mb-2 font-bold">{children}</h2>;
}

/** 개인정보처리방침 (손님 QR 단골 서비스) */
export default function Privacy() {
  const [i, setI] = useState<Info | null>(null);
  useEffect(() => {
    fetch("/api/join/info").then((r) => r.json()).then(setI);
  }, []);
  if (!i) return <p className="mt-20 text-center text-ink-2">불러오는 중…</p>;
  const store = i.storeName || "매장";

  return (
    <article className="mx-auto max-w-2xl pt-4 text-sm leading-relaxed">
      <h1 className="text-xl font-bold">{store} 개인정보처리방침</h1>
      <p className="mt-2 text-ink-2">
        {store}(이하 &lsquo;매장&rsquo;)은 매장 QR로 참여하는 단골 회원 서비스(방문 확인, 쿠폰 발급)를 운영하면서 「개인정보 보호법」에 따라 손님의 개인정보를 아래와 같이 처리합니다.
      </p>

      <H>1. 처리하는 개인정보 항목과 수집 방법</H>
      <ul className="list-disc space-y-1 pl-5">
        <li><b>필수</b>: 카카오 회원번호, 카카오 닉네임, 카카오톡 채널 추가 여부, 방문 일시, 쿠폰 발급·사용 기록</li>
        <li><b>선택</b>: 카카오계정 전화번호, 생일(월·일, 양력/음력 구분), 혜택(광고) 메시지 수신 동의 여부와 동의 일시</li>
        <li>수집 방법: 손님이 매장 QR 화면에서 동의한 뒤 카카오 로그인 동의 화면을 통해 받습니다.</li>
      </ul>

      <H>2. 처리 목적</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>회원 확인, 방문 확인(하루 한 번), 첫 방문 쿠폰 발급과 쿠폰 사용 확인</li>
        <li>전화번호: 혜택 메시지 수신에 동의한 회원에게만 재방문·생일 쿠폰 등 혜택(광고) 메시지를 카카오톡 브랜드 메시지로 보내는 데 사용합니다. 수신에 동의하지 않은 회원에게는 보내지 않습니다.</li>
        <li>생일: 생일 쿠폰을 보낼 날짜를 정하는 데만 사용합니다. 태어난 해는 수집하지 않습니다.</li>
      </ul>

      <H>3. 보유 및 이용 기간</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>회원 탈퇴 시 즉시 삭제합니다.</li>
        <li>마지막 방문일로부터 2년이 지나면 자동으로 삭제합니다.</li>
      </ul>

      <H>4. 제3자 제공</H>
      <p>매장은 손님의 개인정보를 제3자에게 제공하지 않습니다. 다만 법령에 특별한 규정이 있는 경우는 예외로 합니다.</p>

      <H>5. 처리 위탁</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>주식회사 카카오: 카카오 로그인(본인 확인), 카카오톡 채널, 카카오톡 메시지 전달</li>
        <li>솔라피(주식회사 누리고): 혜택 메시지(카카오톡 브랜드 메시지) 발송 대행 (수신 동의 회원에 한함)</li>
        {i.privacyHosting && <li>{i.privacyHosting}: 회원 정보를 보관하는 서버 운영</li>}
      </ul>

      <H>6. 파기 절차와 방법</H>
      <p>보유 기간이 끝나거나 탈퇴한 경우 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 삭제합니다.</p>

      <H>7. 손님(정보주체)의 권리와 행사 방법</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>언제든지 개인정보 열람, 정정, 삭제, 처리 정지를 요구할 수 있습니다.</li>
        <li>쿠폰 화면(내 쿠폰 보기)에서 혜택 메시지 수신을 끄거나 회원 탈퇴(즉시 삭제)를 할 수 있습니다.</li>
        <li>카카오톡에서 매장 채널을 차단하면 메시지를 더 이상 받지 않습니다.</li>
        <li>아래 개인정보 보호책임자에게 연락해서 요청할 수도 있습니다.</li>
      </ul>

      <H>8. 안전성 확보 조치</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>관리 화면은 비밀번호를 아는 사람만 접근할 수 있습니다.</li>
        <li>모든 통신은 암호화(HTTPS)하고, 관리 화면에는 전화번호 일부를 가려서 보여줍니다.</li>
        <li>쿠폰 사용 처리는 매장 직원 PIN으로만 할 수 있습니다.</li>
      </ul>

      <H>9. 개인정보 보호책임자</H>
      <ul className="list-disc space-y-1 pl-5">
        <li>매장: {store}{i.address ? ` (${i.address})` : ""}</li>
        <li>보호책임자: {i.privacyOwner || "매장 대표"}</li>
        <li>연락처: {i.privacyContact || "매장으로 문의해주세요"}</li>
      </ul>
      <p className="mt-2 text-ink-2">
        개인정보 침해에 대한 신고나 상담은 개인정보침해신고센터(국번 없이 118), 개인정보분쟁조정위원회(1833-6972)에 문의할 수 있습니다.
      </p>

      <H>10. 시행일</H>
      <p>이 개인정보처리방침은 {EFFECTIVE}부터 적용합니다.</p>
    </article>
  );
}
