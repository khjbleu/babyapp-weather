# babyapp-weather

「오늘의 옷차림」 앱이 읽는 날씨 파일을 GitHub Actions 로 만들어 GitHub Pages 로 공개한다.
서버 없이 기상청 자료만 쓰고, 기상청 키는 저장소 Secret 에만 둔다. 앱은 자기 지역 파일만 내려받는다.

## 공개되는 파일 (data 브랜치 → Pages)

| 경로 | 내용 | 갱신 |
|---|---|---|
| `forecast/<지역 코드>.json` | `{region, source, today, tomorrow, updated_at}` | 1시간마다 확인, 새 발표(3시간마다)가 있을 때만 받음 |
| `history/<지역 코드>/<연도>.json` | `{ "YYYY-MM-DD": {날씨}, … }` | 매일 12:40 KST, 지난 7일 |
| `status/forecast.json`, `status/history.json` | 마지막 실행 결과(성공·실패 수) | 실행할 때마다 |

하루 날씨: `{date, condition(clear|partly|cloudy|rain|snow), t_min, t_max, t_am(08시), t_pm(18시), pm_grade}`.
지역 코드는 앱과 같은 시·군·구 행정코드 10자리(`data/sigungu.json`, 252곳).

## 자료와 만드는 법

- **예보**: 기상청 단기예보(VilageFcst). 지역 중심점을 기상청 격자로 바꿔 격자마다 한 번 부른다(238격자).
  오늘은 아침 02시 발표로 하루 한 번(오늘 최저기온·08시 기온이 들어 있음), 내일은 최신 발표로 계속 고친다.
  GitHub 실행 서버에서 기상청에 연결이 안 되면 새 서버를 받아 한 번 더 하고, 그것도 안 될 때만 회차를 실패로 끝낸다.
  하루 약 2,100회 호출 — 개발 계정 한도(1만 회) 안.
- **지난 날씨**: 기상청 지상(종관, ASOS) 일자료. 지역마다 가까운 관측소 3곳(`data/stations.json`)을 정해 두고,
  가장 가까운 곳에 그날 자료가 없으면 다음 곳을 쓴다. 날씨는 새 눈 → 눈, 강수 0.5mm 이상 → 비,
  아니면 평균 전운량 0~5 맑음 · 6~8 구름 많음 · 9~10 흐림. (관측 자료라 08·18시 기온은 없음)
- 관측소 좌표는 가장 가까운 관측소를 고르는 데만 쓰는 대략값이다.

## 처음 설정 (저장소 주인이 한 번)

1. 공공데이터포털(data.go.kr)에서 활용 신청 (둘 다 자동 승인)
   - 기상청_단기예보 ((구)_동네예보) 조회서비스
   - 기상청_지상(종관, ASOS) 일자료 조회서비스
2. 마이페이지 > 활용 신청 현황에서 **일반 인증키(Decoding)** 를 복사
3. 이 저장소 **Settings > Secrets and variables > Actions > New repository secret**
   - Name: `KMA_SERVICE_KEY`, Secret: 복사한 키
4. 저장소를 **Public** 으로 (Settings > General > Danger Zone > Change visibility) — 무료 Actions·Pages 조건
5. **Actions** 탭 > "지난 날씨 받기" > Run workflow (days 400) — 지난 1년 채우기
6. **Actions** 탭 > "예보 받기" > Run workflow — 첫 예보
7. **Settings > Pages** > Source: Deploy from a branch, Branch: `data` / `(root)` > Save
8. 몇 분 뒤 `https://khjbleu.github.io/babyapp-weather/forecast/1111000000.json` 이 열리면 끝

키가 막 발급되면 기상청 쪽 등록에 1시간쯤 걸려 `resultCode 30`(등록되지 않은 키)이 날 수 있다. 잠시 뒤 다시 실행한다.

## 주의

- 공개 저장소의 예약 작업은 저장소에 60일 동안 활동이 없으면 GitHub 이 멈출 수 있다. 데이터가 계속 커밋되므로 보통은 괜찮지만,
  멈추면 Actions 탭에서 다시 켠다(앱은 마지막 파일을 쓰고, 날씨가 비면 직접 입력할 수 있다).
- 예약 실행은 GitHub 사정으로 몇 분~몇십 분 늦을 수 있다.

## 개발

```bash
npm ci
npm test          # 기상청 응답은 모두 mock
npm run typecheck
KMA_SERVICE_KEY=... SITE_DIR=site npm run forecast   # 로컬에서 실제로 받아 보기
KMA_SERVICE_KEY=... SITE_DIR=site npm run history 7
```
