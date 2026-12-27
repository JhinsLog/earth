#!/usr/bin/env bash
# 성능 테스트 실행기. 방법과 결과는 perf/README.md, 실시간 화면은 https://earth-perf.jhinslog.com
#
#   ./perf/run.sh up                                   # 격리 스택 기동(운영과 같은 이미지 + 수집기·화면)
#   SUBS=1000 RATE=5 ./perf/run.sh fanout              # 실시간 전파 측정 1회
#   N=10000 ./perf/run.sh seed                         # 지역 구독을 N개로 맞춘다
#   RATE=5 ./perf/run.sh create                        # 플레어 등록 응답 시간 측정 1회
#   ./perf/run.sh down                                 # 측정 대상과 데이터 삭제(기록·화면은 남김)
#   ./perf/run.sh purge                                # 기록까지 모두 삭제
#
# TYPE으로 테스트 종류를 붙인다(load 부하·stress 스트레스·breakpoint 한계점·soak 지속·spike 급증). 화면에서 종류·회차별로 골라 본다.
set -euo pipefail

cd "$(dirname "$0")"
PROJECT=earth-perf
K6_IMAGE=grafana/k6:1.3.0

# 비밀값은 실행 환경마다 무작위로 만들어 파일에만 둔다. 저장소에 올리지 않고(.gitignore) 화면에 찍지 않는다.
secret() {
  local file=$1
  if [[ ! -s $file ]]; then
    (umask 077; head -c 32 /dev/urandom | base64 | tr -d '\n/+=' > "$file")
  fi
  cat "$file"
}
export JWT_SECRET GRAFANA_ADMIN_PASSWORD
JWT_SECRET=$(secret .jwt-secret)
GRAFANA_ADMIN_PASSWORD=$(secret .grafana-admin-password)

# k6를 띄운다. 수치는 끝난 뒤 요약(results/)과 함께, 실행 중에는 Prometheus로 밀어 넣어 화면에 바로 보인다.
# 지연은 히스토그램으로 보낸다(TREND_AS_NATIVE_HISTOGRAM). 백분위 값(p95)으로 보내면 k6가 측정 시작부터 누적해 계산해서,
# 도중에 밀리기 시작해도 화면의 선이 늦게 움직인다. 히스토그램이면 화면이 최근 구간(예: 10초)만으로 p95를 낸다.
# 화면에서 회차를 읽기 쉽게 사람이 읽는 이름표를 붙인다. 파일 이름(tag)은 정렬·검색용으로 따로 둔다.
#   run        회차 이름 "12-14 03:45 · 접속 1000명 · 초당 5건"
#   test       무엇을 쟀나 (실시간 전파 / 플레어 등록)
#   kind       테스트 종류 (부하 / 스트레스 / 한계점 / 지속 / 급증) ← TYPE
#   users·rate·region_subs  측정 조건 (동시 접속자 / 초당 등록 / 지역 구독 수)
kind_label() {
  case "${TYPE:-load}" in
    load) echo 부하 ;; stress) echo 스트레스 ;; breakpoint) echo 한계점 ;; soak) echo 지속 ;; spike) echo 급증 ;;
    *) echo "$TYPE" ;;
  esac
}

k6() {
  local script=$1 tag=$2 test=$3 run=$4 users=$5 rate=$6 region=$7; shift 7
  docker run --rm --name "${PROJECT}-k6" --cpuset-cpus 2,3 --user "$(id -u):$(id -g)" \
    --network "${PROJECT}_default" \
    -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
    -e K6_PROMETHEUS_RW_TREND_AS_NATIVE_HISTOGRAM=true \
    -e K6_PROMETHEUS_RW_PUSH_INTERVAL=2s \
    "$@" \
    -v "$PWD/k6:/scripts:ro" -v "$PWD/results:/results" \
    "$K6_IMAGE" run --quiet -o experimental-prometheus-rw \
    --tag testid="$tag" --tag run="$run" --tag test="$test" --tag kind="$(kind_label)" \
    --tag users="$users" --tag rate="$rate" --tag region_subs="$region" \
    --summary-export "/results/${tag}.json" "/scripts/${script}" \
    | tee "results/${tag}.txt"
}

case "${1:-}" in
  up)
    # DB·Redis는 매번 빈 상태로 시작한다(-V: 이름 없는 볼륨 새로 만들기). 측정 기록(Prometheus)은 이름 있는 볼륨이라 남는다.
    docker compose -p "$PROJECT" up -d -V
    echo "백엔드 기동 대기..."
    for _ in $(seq 1 90); do
      if curl -fsS -m 2 http://127.0.0.1:18081/actuator/health 2>/dev/null | grep -q UP; then echo "준비 완료"; exit 0; fi
      sleep 2
    done
    echo "백엔드가 뜨지 않았습니다. docker compose -p $PROJECT logs backend 로 확인하세요." >&2
    exit 1
    ;;
  fanout)
    SUBS=${SUBS:-100}; RATE=${RATE:-5}; HOLD=${HOLD:-60}
    tag="fanout-s${SUBS}-r${RATE}-$(date +%Y%m%d-%H%M%S)"
    mkdir -p results
    k6 fanout.js "$tag" "실시간 전파" "$(date '+%m-%d %H:%M') · 접속 ${SUBS}명 · 초당 ${RATE}건" "$SUBS" "$RATE" "-" \
      -e SUBS="$SUBS" -e RATE="$RATE" -e HOLD="$HOLD" -e TAIL="${TAIL:-10}" \
      -e SOCKETS_PER_VU="${SOCKETS_PER_VU:-50}" -e PUBLISHERS="${PUBLISHERS:-50}"
    ;;
  create)
    RATE=${RATE:-5}; HOLD=${HOLD:-60}
    subs=$(docker compose -p "$PROJECT" exec -T postgres psql -U earth -d earth -tAc 'SELECT count(*) FROM region_subscriptions')
    tag="create-r${RATE}-sub${subs}-$(date +%Y%m%d-%H%M%S)"
    mkdir -p results
    k6 create.js "$tag" "플레어 등록" "$(date '+%m-%d %H:%M') · 지역 구독 ${subs}개 · 초당 ${RATE}건" "-" "$RATE" "$subs" \
      -e RATE="$RATE" -e HOLD="$HOLD" -e PUBLISHERS="${PUBLISHERS:-50}"
    ;;
  seed)
    curl -fsS -o /dev/null "http://127.0.0.1:18080/api/dev/login?nickname=lt-subowner"
    docker compose -p "$PROJECT" exec -T postgres psql -U earth -d earth -v n="${N:?N=구독 수}" < seed-subscriptions.sql
    ;;
  down)
    # 측정 대상(백엔드·DB·Redis)과 그 데이터만 지운다. 측정 기록과 화면은 남겨 지난 회차를 계속 볼 수 있다.
    docker compose -p "$PROJECT" rm -fsv backend postgres redis
    ;;
  purge)
    # 측정 기록까지 모두 지운다.
    docker compose -p "$PROJECT" down -v
    ;;
  *)
    echo "사용법: $0 up | fanout | create | seed | down | purge" >&2
    exit 2
    ;;
esac
