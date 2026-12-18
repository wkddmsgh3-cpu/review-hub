# 리뷰허브 서버 보안 점검·비밀번호 교체 절차

이번 수정 전 버전에서 남았을 수 있는 기록을 확인하고 정리하는 방법이에요.
**이 문서의 명령은 서버 관리자가 직접 실행해요.** 결과에 나온 실제 값(비밀번호·쿠키 등)은 채팅이나 문서에 붙여넣지 마세요.

## 1. 무엇이 남았을 수 있나

| 위치 | 이전 버전에서 남았을 수 있는 것 | 원인 |
| --- | --- | --- |
| `/var/log/review-hub-setup.log` | 앱 비밀번호(APP_PASSWORD) | 설치 스크립트가 `set -x`(명령 추적)로 실행돼서, 설정 파일을 읽는 줄이 값과 함께 기록됨 |
| `/opt/review-hub/data/captures/*-record-*.json` | 로그인 창에서 오간 응답 본문, 일부 요청 본문 | 로그인 창이 열려 있는 동안 응답을 기록함 (비밀번호 키 이름은 가렸지만, 다른 이름의 값은 남을 수 있음) |
| `/opt/review-hub/data/captures/*-last-sync.json` | 리뷰 페이지 응답 원본 (손님 닉네임·주문 메뉴 등) | 수집할 때마다 원본을 저장함 |
| `/opt/review-hub/data/browser/<플랫폼>/` | 로그인 상태(쿠키) | **정상 동작에 필요해요.** 지우면 다시 로그인해야 해요 |

이번 수정 후에는 로그인 창 기록이 없고, 수집 원본은 `CAPTURE_RAW=1`을 켰을 때만 저장해요. 설치 스크립트의 명령 추적도 껐어요.

> **지우면 안 되는 파일:** `data/browser-lock.db`, `data/browser-lock.info` 는 웹 서버와 워커가 브라우저를 하나만 쓰도록 나누는 잠금이에요.
> 서버가 켜져 있을 때 지우면 두 프로세스가 동시에 브라우저를 띄울 수 있어요. 잠금은 프로세스가 끝나면 운영체제가 알아서 풀기 때문에
> 손으로 지울 일은 없어요. (예전 버전의 `data/browser.lock` 은 더 쓰지 않아요. 서버를 멈춘 상태에서만 지워요.)

## 2. 점검 (값은 화면에 출력하지 않는 방식)

```bash
# 설치 로그에 비밀번호 줄이 있는지: 줄 수만 셈
sudo grep -c 'APP_PASSWORD' /var/log/review-hub-setup.log

# 기록 파일이 있는지, 크기·날짜만 봄
sudo ls -la /opt/review-hub/data/captures/ 2>/dev/null

# 기록 파일 안에 비밀번호처럼 보이는 키가 있는지: 파일 이름만 출력
sudo grep -lEi '"(password|passwd|pw|pwd|otp|token|accessToken|refreshToken|cookie)"' /opt/review-hub/data/captures/*.json 2>/dev/null
```

## 3. 정리

1. 앱 업데이트(이번 수정 반영)를 먼저 해요. 그래야 정리한 뒤 다시 쌓이지 않아요.
2. 기록 파일 삭제 (리뷰 데이터·로그인 상태와는 별개라 앱 동작에 영향 없음):
   ```bash
   sudo rm -f /opt/review-hub/data/captures/*.json
   ```
3. 설치 로그 삭제 (설치가 끝났다면 더 쓸 일 없음):
   ```bash
   sudo rm -f /var/log/review-hub-setup.log
   ```
4. 아래 4번 순서대로 앱 비밀번호를 바꿔요. 로그에 남았던 비밀번호는 노출된 것으로 봐요.

## 4. 앱 비밀번호(APP_PASSWORD) 교체

```bash
sudo nano /opt/review-hub/.env.local      # APP_PASSWORD= 뒤의 값을 새 비밀번호로 바꾸고 저장
sudo systemctl restart review-hub
```

- 바꾸면 휴대폰을 포함한 모든 기기가 로그아웃돼요. 새 비밀번호로 다시 로그인하면 돼요.
- 새 비밀번호는 12자 이상, 다른 곳에서 쓰지 않는 것으로 정해요.
- 네이버 클라우드 서버 생성 때 Init Script에 적었던 비밀번호도 같은 값이라면, 그 값도 노출된 것으로 보고 위 방법으로 바꿔요.

## 5. 플랫폼 계정 비밀번호

리뷰허브는 플랫폼 비밀번호를 저장하지 않지만, 이전 버전의 로그인 창 기록(1번 표)에는 요청 일부가 남았을 수 있어요.
2번 점검에서 `record` 파일이 나왔다면, 그 기간에 로그인한 플랫폼의 비밀번호를 각 사장님 사이트에서 바꾸는 걸 권해요.
비밀번호를 바꾼 뒤에는 리뷰허브 연결 화면에서 다시 로그인하면 돼요.

## 6. 되돌리기(롤백)

이번 수정에 문제가 있으면 서버에서 이전 버전으로 돌아갈 수 있어요.

```bash
cd /opt/review-hub
sudo git checkout dc6bbb4      # 수정 전 마지막 버전
sudo npm ci && sudo npm run build && sudo systemctl restart review-hub
```

롤백하면 로그인 창 기록이 다시 켜지니, 문제가 해결되면 `sudo git checkout main` 후 앱 업데이트로 최신 버전으로 다시 올려주세요.
(롤백 상태에서는 앱의 업데이트 버튼이 동작하지 않아요. `git checkout main` 을 먼저 해야 해요.)

## 7. 브라우저 종료 확인 실패 복구 (관리자)

연결 화면에 "이전 브라우저가 꺼졌는지 확인하지 못해서 로그인 창과 리뷰 수집을 잠시 막아뒀어요"가 보이면,
앱이 남은 브라우저를 강제 종료했지만 사라졌는지 확인하지 못한 상태예요. 이때는 잠금을 일부러 풀지 않아서
브라우저가 두 개 뜨지 않아요. 앱이 15초마다(5분 뒤부터는 1분마다) 스스로 다시 확인하고, 확인되면 바로 풀려요.

몇 분이 지나도 그대로면:

```bash
ps -eo pid,stat,args | grep 'data/browser/' | grep -v grep   # 남은 브라우저 확인 (STAT 이 D 면 디스크·메모리 대기 중)
free -m                                                       # 메모리·스왑이 꽉 찼는지 확인
sudo systemctl restart review-hub                             # 서비스 재시작: 잠금은 운영체제가 풀어요
```

- 재시작 뒤 첫 실행 전에 앱이 남은 브라우저를 다시 정리·확인하고, 남아 있으면 새 브라우저를 띄우지 않아요.
- 재시작으로도 안 되면 서버 재부팅이 필요해요. 잠금 파일(browser-lock.db·browser-lock.info)은 지우지 마세요.
