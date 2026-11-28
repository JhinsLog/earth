# Earth Frontend

'Earth' — 전 세계 실시간 플레어 공유 서비스의 웹 프론트엔드.

- React 19 + TypeScript + Vite
- **라스 홈**(`HomeGlobe`, three.js) — 첫 화면의 실사 3D 지구. 실제 자전·낮밤·달빛, 서버가 합성한 실시간 구름,
  도시 불빛(설정), 지진 원 셰이더
- **라스 맵**(`MapGlobe`, MapLibre GL 5 globe 투영) — 라스 홈을 확대하면 이어지는 지도. 저배율 Blue Marble,
  고배율 Esri 위성, OpenFreeMap 다국어 지명, 사용자 정의 WebGL 레이어로 낮밤·구름(쌍삼차 보간), 밤 지역 손전등, 서울 지하철
- 두 화면 전환은 들어오는 쪽이 준비될 때까지 나가는 쪽을 남겨 덮는다(D-26)
- `zustand` — 인증·플레어·차단·설정 상태
- `@stomp/stompjs` + `sockjs-client` — 실시간 플레어 피드 & 플레어별 채팅방, 재연결 시 재구독 + REST 보충(D-11)

## 실행

```bash
cp .env.example .env   # 백엔드 주소 확인
npm install
npm run dev
npm run build          # tsc -b + vite build
npm run lint           # oxlint
```

백엔드(`../backend`)가 `http://localhost:8080`에서 떠 있어야 로그인/플레어 등록/채팅이 동작합니다.

## 구조

- `components/globe` — 라스 홈(`HomeGlobe`), 라스 맵(`MapGlobe`), 지도 스타일(`mapStyle`), 낮밤·구름 레이어(`mapDaylightLayer`),
  지진(`quakeShader`, `mapQuakeLayer`), 지하철(`subwayLayer`), 배경 별(`Starfield`), 수치 상수(`constants`)
- `components/panel` — 플레어 상세 패널(사실 확인·신고), 채팅방, 등록 모달
- `components/settings`, `account`, `auth`, `layout` — 옵션 스위치, 닉네임·차단, 로그인, 상단 바
- `store` — 인증, 플레어 목록 + 실시간 구독, 차단 목록, 설정
- `lib` — axios(토큰 갱신), STOMP 클라이언트, 접속 위치, 태양 위치, 행동 로그(`telemetry`)
- `types.ts` — 백엔드 DTO 대응 타입, 플레어 색 규칙(`flareColor`, D-27)

## 플레어 색

| 주체 | 색 |
| --- | --- |
| 사용자 | 분류 색(빨강~보라 띠는 사용자 몫으로 남겨 둠) |
| 공공 정보(교통 돌발 등) | 흰색 |
| 축제·행사 | 분홍 |
| 화산 | 자홍 |
| 지진 | 은백색 퍼지는 원 |
| 위치만 공개 | 회색 |

## 알려진 제약

- 프론트엔드 자동화 테스트는 없다. 실시간 경로는 브라우저 두 개로 수동 확인한다.
- 지역 구독 알림 화면이 없다(API만 있음).
- 레벨은 표시만 하고 구간이 정해지지 않았다.
