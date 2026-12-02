# Earth Backend

'Earth' — 전 세계 실시간 플레어 공유 서비스의 백엔드입니다.

- Java 25 / Spring Boot 4.0.6
- PostgreSQL (Flyway 마이그레이션), Redis (실시간 브로드캐스트 pub/sub + refresh token 저장소)
- Google OAuth2 로그인 → JWT(access/refresh) 발급
- STOMP over WebSocket: `/topic/flares`(전체 공개 실시간 플레어 피드), `/topic/chat.{flareId}`(플레어별 채팅방)

## 실행

```bash
docker compose up -d      # PostgreSQL + Redis
cp .env.example .env      # 값 채운 뒤
./gradlew bootRun
```

Google Cloud Console에서 OAuth 클라이언트를 만들고 승인된 리디렉션 URI에
`http://localhost:8080/login/oauth2/code/google` 를 등록해야 합니다.

## 구현 범위

| 영역 | 주요 API | 비고 |
| --- | --- | --- |
| 인증 | `/oauth2/authorization/google`, `POST /api/auth/refresh`, `POST /api/auth/logout` | OIDC `openid`만 요청해 계정 ID(`sub`)만 받음(D-16). refresh는 회전·폐기 |
| 사용자 | `GET /api/users/me`, `PATCH /api/users/me/nickname`, `PUT·DELETE /api/users/me/blocks/{userId}` | 비슷한 이름 사칭 방지, 30일에 한 번 변경(D-17). 차단(D-13) |
| 플레어 | `GET /api/flares`(bbox), `GET·PUT·DELETE /api/flares/{id}`, `POST /api/flares` | 비로그인은 접속 국가 밖이면 위치만(D-8). 시간당 5건(D-3) |
| 사실 확인 | `POST·DELETE /api/flares/{id}/confirm?kind=` | SEEN·ENDED·DISPUTED 한 사람 한 표(D-20) |
| 신고·검열 | `POST /api/flares/{id}/report`, `/api/admin/flares/**`(ADMIN) | 3명 신고 시 자동 가림, 운영자 복구·삭제(D-24) |
| 질문 핑 | `POST /api/flares/questions`, `POST·DELETE /api/flares/{id}/chat/{msgId}/helpful`·`/fold`, `POST /api/flares/{id}/question/seen`, `POST·DELETE /api/flares/{id}/question/more` | '?'로 열리고, 질문자 채택 또는 다른 사람 3명의 "도움이 됐어요"로 플레어가 된다(D-28) |
| 채팅 | `GET /api/flares/{id}/chat`, STOMP `/app/chat.{id}.send` | 로그인 필요, 분당 20건·같은 내용 제한 |
| 지구본 | `GET /api/globe/clouds`, `GET /api/globe/quakes`, `GET /api/geo/me` | 실시간 구름 합성, 지진(기상청·USGS) |
| 지역 구독 | `POST·GET·DELETE /api/subscriptions`, `GET /api/notifications` | 알림은 폴링 |
| 로그 수집 | `POST /api/client-events` | 브라우저 오류·행동 → Loki(D-15) |

**스케줄러**(`scheduler/`): 플레어 만료(30초) · 경험치 정산(1분) · 실시간 구름(10분) · 서울 돌발(10분) ·
기상청 지진(1분) · USGS 지진(2분) · 파리 행사(1시간) · 화산(6시간) · 스키장(매일 00:05 KST).

**실시간 토픽**: `/topic/flares`(로그인), `/topic/flares.public`(위치만), `/topic/flares.country.{CC}`,
`/topic/chat.{flareId}`. 모두 Redis pub/sub을 거쳐 커밋된 뒤에만 나간다(D-1).

**테스트**: `./gradlew test`는 Testcontainers로 실제 PostgreSQL(PostGIS)·Redis를 띄운다(docker 필요).
동시성(등록 한도·공감·정산·신고), 실시간 공개 범위, 외부 동기화 중복 방지를 포함한다.

## 다음 단계 (미구현)

- 레벨 구간(경험치는 정산되지만 레벨은 아직 고정)
- 구독 알림의 실시간 푸시, 공간 인덱스 기반 구독 조회
- 아웃박스 패턴(커밋 후 발행 실패 시 유실)
- 운영자 화면
