# 성능 테스트

운영과 같은 백엔드 이미지를 격리된 스택에 띄우고, k6로 실시간 전파와 플레어 등록을 잰다.
실행 중 수치는 Prometheus로 밀어 넣어 Grafana에서 실시간으로 본다. 결정 기록은 `docs/decisions.md` D-38.

```bash
./perf/run.sh up                          # 격리 스택 기동 (DB·Redis는 매번 빈 상태)
SUBS=1000 RATE=5 ./perf/run.sh fanout     # 실시간 전파 1회
N=10000 ./perf/run.sh seed                # 지역 구독 N개로 맞춤
RATE=5 ./perf/run.sh create               # 플레어 등록 응답 시간 1회
./perf/run.sh down                        # 측정 대상과 데이터 삭제 (기록·화면은 남김)
./perf/run.sh purge                       # 기록까지 삭제
```

`TYPE=load|stress|breakpoint|soak|spike`로 테스트 종류를 붙이면 화면에서 종류·회차별로 고를 수 있다.

## 측정 환경

| 항목 | 값 |
| --- | --- |
| 장비 | LattePanda Alpha — Core m3-7Y30 (2코어 4스레드), 메모리 8GB |
| 대상 | 운영 이미지, `mem_limit` 1536m, `-XX:MaxRAMPercentage=65`, local 프로파일(개발 로그인), 외부 수집기 전부 끔, 등록 한도 해제 |
| CPU 분리 | 백엔드·PostgreSQL·Redis·Prometheus는 0·1번 코어, k6·Grafana는 2·3번 코어 (cpuset) |
| 부하 | k6 1.3.0. `/ws/websocket`에 STOMP로 접속해 `/topic/flares` 구독, 소켓 50개를 VU 하나가 연다. 등록은 50개 계정이 돌아가며 `POST /api/flares` |
| 지표 | 전파 지연 = 등록 요청 시각 → 구독자 수신 시각 (10개 소켓 중 1개만 표본). 전달률 = 받은 수 ÷ (보낸 수 × 접속자) |
| 시간 | 접속 워밍업 → 등록 60초 유지 → 수신 대기(TAIL) 10~30초 |

## 결과 — 실시간 전파 (2026-12-14)

| 동시 접속 | 초당 등록 | 초당 전송 메시지 | 전파 지연 p95 | 전달률 |
| --- | --- | --- | --- | --- |
| 1,000 | 5 | 5,000 | 157 ~ 178ms | 100% |
| 4,000 | 5 | 20,000 | 249 ~ 335ms | 100% |
| 4,000 | 10 | 40,000 | 22 ~ 24s | 48% (TAIL 10s) / 100% (TAIL 30s) |
| 4,000 | 20 | 80,000 | — OutOfMemoryError로 정지 | — |

- 등록 응답 시간(초당 5건): p95 약 40 ~ 140ms.
- 초당 5건은 접속자 4,000명 전원이 시간당 한도(5개)를 다 채워야 나오는 양이다.

## 측정 오염 — 처음 결과가 틀렸던 이유

| 원인 | 증상 | 조치 | 조치 후 |
| --- | --- | --- | --- |
| k6가 서버와 같은 코어를 나눠 씀 | p95 73s | cpuset으로 코어 분리 | 0.34s |
| 메시지마다 지표를 기록해 원격 전송 | p95 5.46s | 지연은 표본(`LATENCY_SAMPLE_EVERY=10`), 수신 수는 1초마다 묶어 기록 | 0.46s |
| 측정 중 Grafana 화면 조회 (k6와 같은 코어) | p95 27s, 부하 평균 13인데 백엔드 CPU 0.6코어 | 측정 중 조회 자제, 해당 회차 제외 | — |

부하 도구가 같은 장비에 있는 한 최대치는 보수적으로 나온다. 신뢰할 만한 한계점은 부하 도구를 다른 장비로 옮겨야 잴 수 있다.

## 발견 — 송신 대기열에 상한이 없다

- 4,000 × 20에서 `clientOutboundChannel` 대기열이 약 25초 만에 0 → 122만 건으로 쌓였고 `OutOfMemoryError`가 났다
  (`results/stuck-s4000-r20.backend.log`).
- 프로세스는 죽지 않고 CPU 1코어를 쓴 채 2시간 넘게 응답 없이 남았다. `-XX:+ExitOnOutOfMemoryError`가 없어 재시작도 일어나지 않는다. 운영도 같다.
- 원인: Spring 기본 송신 채널 실행기는 대기열이 무제한이고, 플레어 하나가 접속자 전원에게 간다(1건 → 4,000건).
- 그동안 백엔드 CPU는 할당된 2코어 중 0.6코어 안팎이었다. 한계는 하드웨어보다 구조에서 먼저 왔다.
- 메모리 상한이 1,792MB 미만이라 JVM이 SerialGC를 고른다(운영 동일). Minor GC 정지는 최대 219ms였다.

## 남은 측정

- 송신 버퍼 상한·전송 시간 제한·느린 구독자 끊기·OOM 시 종료 → 4,000 × 10 전후 비교
- 지역 구독 수(0 / 1만 / 10만)에 따른 등록 응답 시간 — 등록마다 구독 전체를 읽는다(`NotificationService.notifySubscribers`)
- 지도 조회(뷰포트 검색), 접속 몰림

## 파일

| 파일 | 내용 |
| --- | --- |
| `compose.yml` | 격리 스택 (postgres·redis·backend·prometheus·grafana), 포트는 127.0.0.1에만 |
| `run.sh` | 실행기. 비밀값(`.jwt-secret`, `.grafana-admin-password`)은 처음 실행 때 무작위로 만들고 커밋하지 않는다 |
| `k6/fanout.js` · `k6/create.js` | 실시간 전파 · 등록 응답 시나리오 |
| `grafana/build/dashboards.py` | 대시보드 생성기 (`python3 perf/grafana/build/dashboards.py`) |
| `results/` | 회차별 요약(.txt), 서버 지표(.prom, .stats.csv). k6 JSON 요약은 로그인 토큰이 들어 있어 커밋하지 않는다 |
