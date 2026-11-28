# 🌍 Earth

> 전 세계 사람들이 자신이 있는 지역에서 일어난 일을 라스 위에 실시간으로 공유하는 서비스.
> 실사 라스를 드래그·줌으로 탐색하다가, 플레어가 있는 곳을 클릭하면 반짝이는 지점으로
> 확대되며 내용을 확인하고, 로그인 사용자는 그 자리에서 실시간 채팅에 참여할 수 있습니다.

백엔드와 프론트엔드가 공존하는 모노레포로 관리합니다.

> 백엔드에서 풀었던 문제와 측정 수치는 [docs/project-summary.md](./docs/project-summary.md)에 정리했습니다.
> 결정마다의 선택지 비교는 [docs/decisions.md](./docs/decisions.md)에 있습니다.

---

## ✨ 주요 기능

- **라스 홈** — three.js 셰이더로 그린 실사 3D 지구. 실제 자전·낮밤 경계·달빛, 정지궤도 위성 5기를 합성한 10분 단위 실시간 구름
- **라스 맵** — 확대하면 MapLibre GL globe 지도로 이어짐. 위성 사진, 다국어 지명, 밤 지역 손전등(우클릭), 서울 지하철
- **플레어** — 우클릭으로 지점을 찍고 바로 등록. 30분 수명, "나도 봤어요"가 쌓이면 연장(최대 12시간)
- **사실 확인** — 나도 봤어요 · 끝났어요 · 사실과 달라요(한 사람 한 표). 플레어가 끝나면 작성자 경험치를 한 번 정산
- **플레어별 실시간 채팅** — 로그인 사용자, 도배 제한, 욕설·개인정보·사람이 특정되는 위치 사전 차단
- **신고와 자동 가림** — 서로 다른 3명이 신고하면 먼저 가리고 운영자가 복구·삭제
- **외부 정보** — 서울 교통 돌발(공공 정보), 스키장 개장·파리 행사(축제·행사), 화산 주간 보고, 지진(한반도 인근은 기상청, 밖은 USGS)
- **공개 범위** — 비로그인은 접속 국가 안의 플레어만 상세, 밖은 위치만(PostGIS 국경 판정)

---

## 🛠 기술 스택

### Backend (`backend/`)
- Java 25, Spring Boot 4.0.6
- PostgreSQL 17 + PostGIS(국경 판정), Flyway 마이그레이션(V1~V17)
- Redis — 실시간 브로드캐스트(pub/sub), refresh token, 채팅·로그 수집 한도
- Spring Security + OAuth2/OIDC(Google, 계정 ID만 받음) + JWT
- STOMP over WebSocket
- 테스트: JUnit 5 + Testcontainers(실제 PostgreSQL·Redis)
- 관측: Micrometer → Prometheus → Grafana, 로그는 Loki(30일)

### Frontend (`frontend/`)
- React 19 + TypeScript + Vite
- `three` — 라스 홈(지구·구름·대기·지진 셰이더)
- `maplibre-gl` 5 — 라스 맵(globe 투영, 사용자 정의 WebGL 레이어로 낮밤·구름)
- Zustand, Axios, `@stomp/stompjs`

---

## 📡 아키텍처

플레어 하나가 등록되면, 그 순간 접속해 있는 **모든 사용자의 화면에** 실시간으로 플레어가 반짝입니다.

```
클라이언트 → POST /api/flares → 서비스가 DB 저장 + 도메인 이벤트 발행
                                        ↓ 커밋된 뒤에만(@TransactionalEventListener AFTER_COMMIT)
                Redis pub/sub (여러 백엔드 인스턴스로 스케일아웃해도 동일하게 동작)
                                        ↓
     각 인스턴스가 STOMP로 전달: /topic/flares(로그인) · .public(위치만) · .country.{CC}(접속 국가)
```

- 트랜잭션 안에서 내보내면 롤백된 플레어가 전 세계 화면에 뜹니다. 그래서 발행을 커밋 뒤로 구조적으로 강제했습니다.
- 플레어별 채팅방(`/topic/chat.{flareId}`)도 같은 경로를 탑니다.
- 외부 수집은 백엔드 스케줄러가 하고, 브라우저는 우리 서버만 봅니다(구름·지진·외부 플레어).

```
배포: git push → GitHub Actions(테스트 통과 시에만 이미지) → ghcr.io → 홈서버가 3분마다 당겨 교체
운영: 자택 홈서버 1대 · Cloudflare Tunnel(백엔드) · Cloudflare Pages(프론트)
```

---

## ⚡ 개발하며 풀어 본 문제들

문제 → 선택 → 결과(수치) → 검증은 [docs/project-summary.md](./docs/project-summary.md),
결정마다의 선택지와 포기한 것은 [docs/decisions.md](./docs/decisions.md)(D-1 ~ D-27)에 있습니다.

- **동시성** — 등록 한도(동시 15건 → 11건 저장), 공감 수(10명 동시 → 1건)의 경합을 Testcontainers로 재현하고 행 잠금으로 해결
- **공간 쿼리** — 인덱스 후보 5종을 측정해 한국 범위 조회 172 ms → 1.3 ms(20만 행), 범용 계획 고정(436 ms)을 찾아 해결
- **실시간 공개 범위** — REST만 막으면 실시간 피드로 새는 것을 재현하고 토픽을 권한별로 분리
- **외부 데이터 동기화** — "진행 중 목록"만 주는 API를 스냅샷 비교로 맞추고, 중복은 DB 유니크 제약으로 차단
- **재연결** — 끊기면 조용히 멈추던 채팅·피드를 재구독 + REST 보충으로 복구(D-11)
- **경험치 정산** — 끝날 때 한 번, 6곳 동시 정산에도 한 번만 반영. 원장과 사실 확인 이력을 모두 남김
- **Spring Boot 4.0 / MapLibre 최신판** — 문서가 따라오지 못한 지점(모듈 분리, 직렬화기, 필터 표현식)을 소스에서 확인

---

## 🚀 실행

```bash
# 백엔드
cd backend
docker compose up -d      # PostgreSQL + Redis
cp .env.example .env      # GOOGLE_CLIENT_ID/SECRET, JWT_SECRET 채우기
./gradlew bootRun

# 프론트엔드
cd frontend
cp .env.example .env
npm install
npm run dev
```

Google Cloud Console에서 OAuth 클라이언트를 발급받아 승인된 리디렉션 URI에
`http://localhost:8080/login/oauth2/code/google`을 등록해야 로그인이 동작합니다.

---

## 📂 디렉토리 구조

```text
earth/
├── backend/     # Spring Boot API 서버
│   ├── build.gradle.kts
│   └── src/
└── frontend/    # React + MapLibre GL 웹 클라이언트
    ├── package.json
    └── src/
```

각 서브프로젝트의 세부 구현 범위와 알려진 제약은 `backend/README.md`, `frontend/README.md`를
참고하세요.

---

## 🧭 다음 단계

- 레벨 구간과 감정 반응
- 사용자 플레어 색을 활성도에 따라 빨강→보라로(D-27에서 자리를 비워 둠)
- 운영자 화면, 사건 글의 핀 좌표 흐리기
- 지역 구독 알림 실시간 푸시(현재는 폴링)

---

## 📄 License

**All Rights Reserved.** 이 저장소는 포트폴리오/데모 목적으로 소스를 공개한 것으로,
무단 사용·복제·수정·배포·상업적 이용을 허용하지 않습니다. 자세한 내용은 [LICENSE](./LICENSE)를
참고하세요.

단, 지도 이미지·데이터는 제3자 저작물이며 각자의 라이선스를 따릅니다 — NASA GIBS(퍼블릭
도메인), OpenStreetMap/OpenFreeMap(ODbL), Esri, EUMETSAT(CC-BY-4.0), 기상청·서울시(공공누리),
USGS, Smithsonian GVP, 파리시(ODbL). 위 권리 유보는 여기에 미치지 않습니다.
출처별 상세는 [docs/data-sources.md](./docs/data-sources.md)에 있습니다. [LICENSE](./LICENSE)의 THIRD-PARTY ASSETS AND DATA 항목을 참고하세요.
