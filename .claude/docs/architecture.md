# 아키텍처 규칙

> 로드 조건: **계층·모듈 경계, 실시간 경로, 인증 흐름, DB 스키마를 건드릴 때.**
> 계층별 코딩 규칙은 `conventions.md`, 금지 사항은 `prohibited.md`.

## 불변식 1 — 실시간은 Redis pub/sub을 경유한다

```
클라이언트 → POST /api/flares → FlareService (DB 저장)
                                     ↓ RedisMessagePublisher
                   Redis pub/sub  earth:flares / earth:chat:{flareId}
                                     ↓ RedisMessageSubscriber (모든 인스턴스)
              SimpMessagingTemplate → /topic/flares, /topic/chat.{flareId}
```

백엔드 인스턴스를 여러 대로 늘려도 메시지가 한쪽에 고립되지 않게 하려는 설계다.
**새 실시간 기능을 추가할 때 서비스에서 `SimpMessagingTemplate`을 직접 호출하지 않는다.**
`RedisMessagePublisher`에 발행 메서드를 추가하고 `RedisMessageSubscriber`에 릴레이 분기를 넣는다.

### 발행은 커밋된 뒤에 일어난다

**서비스는 `RedisMessagePublisher`도 직접 호출하지 않는다.** 도메인 이벤트를 발행하고,
`@TransactionalEventListener(AFTER_COMMIT)` 리스너가 커밋 후에 내보낸다.

| 무엇 | 어디 |
| --- | --- |
| 플레어 상태 변경 | `domain/flare/FlareChanged` → `realtime/FlareChangedListener` |
| 채팅 메시지 | `domain/chat/ChatMessagePosted` → `realtime/ChatMessagePostedListener` |
| 검열 기록(Loki) | `moderation/ModerationLog` — 가림·복구·삭제가 커밋된 뒤에만 남긴다 |

트랜잭션 안에서 내보내면 이후 단계가 실패해 롤백되었을 때 **존재하지 않는 플레어가 전 접속자
화면에 뜬다.** pub/sub에는 롤백이 없어 되돌릴 수 없고, 사용자는 새로고침해야 사라진다.

구독자 알림도 같은 리스너에서 커밋 후에 만든다. 알림은 부가 기능이라 실패해도 사용자가 쓴
플레어를 무산시켜서는 안 되고, 구독 전수 조회가 느려서 등록 트랜잭션과 사용자 행 잠금을
불필요하게 길게 잡는다.

대가는 반대 방향의 실패다 — 커밋은 됐는데 전파가 실패하면 그 알림은 유실된다. 정석은
아웃박스 패턴이지만 현재 규모에서는 도입하지 않았다.

### STOMP 목적지 계약

| 목적지 | 용도 | 인증 |
| --- | --- | --- |
| `/ws` (SockJS) | 연결 엔드포인트 | 불필요 |
| `/app/chat.{flareId}.send` | 클라이언트 → 서버 발행 | 필요 |
| `/topic/flares` | 전 지구 플레어 피드(전체 정보) | 필요 |
| `/topic/flares.public` | 같은 피드, 위치와 존재만(`restricted`) | 불필요 |
| `/topic/flares.country.{CC}` | 그 나라 플레어의 전체 정보 | 비로그인은 자기 접속 국가(`CF-IPCountry`)만 |
| `/topic/chat.{flareId}` | 플레어별 채팅방 | 필요 |
| `/user/queue/errors` | 처리 실패 사유를 보낸 사람에게만 회신 | 필요 |

### Redis 키·채널

| 키/채널 | 용도 |
| --- | --- |
| `earth:flares` | 신규 플레어 브로드캐스트 채널 |
| `earth:chat:{flareId}` | 채팅 브로드캐스트 채널(패턴 구독) |
| `earth:refresh-token:{userId}` | 사용자당 refresh token 1개(회전·폐기용) |
| `earth:chat-rate:{userId}` | 채팅 도배 제한 카운터(1분 고정 윈도우) |
| `earth:chat-same:…` | 같은 내용 반복 제한(10분에 2회) |
| `earth:client-events:{IP 해시}` | 브라우저 로그 수집 한도(분당 30묶음) |

구독 허용 판정은 `realtime/TopicAccessPolicy` 한 곳이다. 거부는 예외 대신 프레임을 버려,
허용된 공개 피드까지 끊기지 않게 한다(D-8).

## 불변식 2 — 스키마는 Flyway가 소유한다

`spring.jpa.hibernate.ddl-auto: validate`다. 엔티티를 바꾸면 **반드시** 마이그레이션을 새로
추가한다(`V2__...sql`). 기존 `V1__init.sql`은 수정하지 않는다 — 이미 적용된 환경에서
체크섬 불일치로 기동이 실패한다.

테이블: `users`, `flares`, `flare_confirmations`, `flare_confirmation_events`, `chat_messages`, `chat_message_helpfuls`(V18 질문 핑 "도움이 됐어요"),
`region_subscriptions`, `notifications`, `user_blocks`, `nickname_holds`, `exp_ledger`,
`flare_reports`, `moderation_actions`, `country_boundaries`(PostGIS).
마이그레이션은 `V18__`까지 적용돼 있으므로 다음에 추가할 것은 `V19__`다.

기록용 표(`exp_ledger`, `flare_confirmation_events`, `moderation_actions`)는 외래 키를 걸지 않는다.
원본이 정리돼도 기록은 남아야 하기 때문이다(D-21, D-24).

## 불변식 3 — 인증은 JWT, 세션은 없다

```
GET /oauth2/authorization/google
  → EarthOidcUserService (구글 ID 토큰의 sub만 사용) → GoogleUserRegistrar (처음이면 자동 닉네임으로 가입)
  → OAuth2SuccessHandler (access/refresh 발급, refresh는 Redis 저장)
  → 302 → OAUTH_REDIRECT_URL?accessToken=..&refreshToken=..
  → 프론트 OAuthRedirectPage → localStorage(earth:accessToken / earth:refreshToken)
```

- 필터체인은 `STATELESS`. 서버 세션에 상태를 두지 않는다.
- JWT에 **`typ` 클레임**(`access` / `refresh`)이 있고, 진입점 세 곳에서 각각 용도를 검증한다:
  `JwtAuthenticationFilter`(HTTP), `StompAuthChannelInterceptor`(STOMP), `AuthController`(재발급).
  **새 인증 진입점을 추가하면 여기서도 반드시 용도를 검증한다.** 검증을 빠뜨리면 14일짜리
  refresh token이 API 인증에 그대로 통용된다.
- refresh token은 사용자당 하나만 Redis에 유지되어 재발급 시 회전되고 로그아웃 시 폐기된다.

## 엔드포인트 접근 정책

| 범위 | 대상 |
| --- | --- |
| 비로그인 허용 | `GET /api/flares`, `GET /api/flares/{id}`(라스에 플레어가 보여야 하므로), `GET /api/geo/me`, `GET /api/globe/clouds`, `GET /api/globe/quakes`, `POST /api/client-events`, `/api/auth/refresh`, `/ws/**`, `/oauth2/**`, `/login/**`, `/actuator/health` |
| 인증 필요 | 그 외 `/api/**`. 채팅 `/api/flares/*/chat/**`은 조회·전송 모두 |
| ADMIN 역할 | `/api/admin/**`(검열: 가리기·복구·삭제). 역할은 요청마다 DB에서 읽는다 |

비로그인 사용자가 접속 국가 밖의 플레어를 보면 위치와 존재만 받는다(`restricted`). 판정은 서버가 하고
REST와 실시간 피드가 같은 기준을 쓴다.

새 엔드포인트를 추가하면 `SecurityConfig`의 규칙에도 명시한다. `/api/**`가 기본 인증이므로
공개해야 하는 것만 예외로 올린다(그 반대가 아니다).

## 정책 수치 (전부 `earth.*` 설정값)

| 항목 | 기본값 | 위치 |
| --- | --- | --- |
| 플레어 등록 제한 | 5건/시간 | `earth.flare.max-per-hour` |
| 플레어 기본 수명 | 30분 | `earth.flare.ttl-minutes` |
| "나도 봤어요" 1건당 연장 / 상한 | 5분 / 생성 후 12시간 | `earth.flare.confirm-extension-minutes`, `max-lifetime-hours` |
| 채팅 전송 제한 | 20건/분, 같은 내용 10분에 2회 | `earth.chat.max-per-minute`, `max-same-content` |
| 자동 가림 신고 수 | 서로 다른 3명 | `earth.moderation.hide-threshold` |
| 경험치 | "봤어요" 3명마다 +5(최대 50), "사실과 달라요" 우세 시 3명마다 −5 | `earth.exp.*` |
| 지진 표시 | 규모 3.0 이상, 24시간 | `earth.quakes.*` |
| 채팅 입장 최소 레벨 | 1 | `earth.chat.min-level-to-join` |
| access token 유효기간 | 1시간 | `earth.jwt.access-token-validity-ms` |
| refresh token 유효기간 | 14일 | `earth.jwt.refresh-token-validity-ms` |

**제한은 항상 서비스 계층에서 강제한다.** 클라이언트 안내는 우회 가능하다.

## 알려진 구조적 제약

새 기능을 붙이기 전에 이미 알려진 항목인지 확인한다.

- **레벨**: 경험치는 정산된다(D-21). 레벨 구간이 정해지지 않아 `users.level`은 아직 바뀌지 않는다.
- **구독 알림**: 실시간 푸시가 없고 `GET /api/notifications` 폴링만 지원한다.
  `NotificationService.notifySubscribers()`가 `findAll()`로 전수 조회 후 메모리 필터링을 한다 —
  구독 수가 늘면 공간 인덱스 기반 질의로 바꿔야 한다. 화면(알림·지역 구독 UI)도 없다.
- **아웃박스 없음**: 커밋 후 발행이 실패하면 그 메시지는 유실된다. 새로고침하면 DB에서 다시 보인다.
- **운영자 화면 없음**: 검열 API(`/api/admin/flares/**`)만 있다.
- **인스턴스 1대**: 다중 인스턴스 경로(Redis 릴레이, 유니크 제약)는 테스트로만 검증했다.
