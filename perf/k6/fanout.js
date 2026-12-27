// 플레어 실시간 전파 부하 측정.
//
// 구독자 SUBS명이 WebSocket(STOMP)으로 /topic/flares를 구독한 상태에서, 발행자가 초당 RATE개씩 플레어를 등록한다.
// 등록 직전 시각을 제목에 넣어 두고, 구독자가 받는 순간 빼서 "등록 요청 → 다른 사람 화면 도착" 지연을 잰다.
// 이 값에는 HTTP 처리, 트랜잭션 커밋, Redis pub/sub, STOMP 브로커의 전송 대기가 모두 들어 있다.
//
// 발행자와 구독자가 같은 호스트의 시계를 쓰므로 시각 차이가 곧 지연이다(다른 장비였다면 시계 오차가 섞인다).
//
// 환경 변수
//   BASE            백엔드 주소 (기본 http://backend:8080)
//   SUBS            구독자(웹소켓) 수
//   SOCKETS_PER_VU  VU 하나가 여는 웹소켓 수. k6의 VU 하나는 수 MB라 소켓마다 VU를 두면 측정 장비가 먼저 무너진다.
//   RATE            초당 등록 수
//   HOLD            등록을 이어 가는 시간(초)
//   PUBLISHERS      등록에 쓰는 계정 수. 한 계정만 쓰면 등록 한도 검사의 사용자 행 잠금에서 줄을 서서 다른 병목을 잰다.
import http from 'k6/http'
import { WebSocket } from 'k6/experimental/websockets'
import { Counter, Rate, Trend } from 'k6/metrics'
import exec from 'k6/execution'

const BASE = __ENV.BASE || 'http://backend:8080'
const WS_URL = `${BASE.replace(/^http/, 'ws')}/ws/websocket`
const SUBS = Number(__ENV.SUBS || 100)
const SOCKETS_PER_VU = Number(__ENV.SOCKETS_PER_VU || 50)
const RATE = Number(__ENV.RATE || 5)
const HOLD = Number(__ENV.HOLD || 60)
const PUBLISHERS = Number(__ENV.PUBLISHERS || 50)
/** 모든 구독자가 붙을 때까지 기다리는 시간(초). 등록은 이 뒤에 시작한다. */
const WARMUP = Number(__ENV.WARMUP || 20)
/** 마지막 등록 뒤 늦게 오는 메시지를 기다리는 시간(초). */
const TAIL = Number(__ENV.TAIL || 10)
const MARK = 'lt:'
/**
 * 지연을 재는 구독자 비율의 역수(10이면 10명 중 1명). 모든 메시지마다 수치를 남기면 k6가 그 수치를 실시간으로
 * Prometheus에 보내느라 받는 쪽 처리가 밀린다(1000명 × 초당 5건에서 p95 0.46초 → 5.46초로 왜곡, 2026-12-14).
 * 받은 수는 모든 구독자가 세되 1초마다 묶어서 남긴다.
 */
const LATENCY_SAMPLE_EVERY = Number(__ENV.LATENCY_SAMPLE_EVERY || 10)

const subVus = Math.ceil(SUBS / SOCKETS_PER_VU)

export const options = {
  scenarios: {
    subscribers: {
      executor: 'per-vu-iterations',
      exec: 'subscribe',
      vus: subVus,
      iterations: 1,
      maxDuration: `${WARMUP + HOLD + TAIL + 30}s`,
    },
    publishers: {
      executor: 'constant-arrival-rate',
      exec: 'publish',
      rate: RATE,
      timeUnit: '1s',
      duration: `${HOLD}s`,
      startTime: `${WARMUP}s`,
      preAllocatedVUs: Math.max(10, RATE * 2),
      maxVUs: Math.max(50, RATE * 10),
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  setupTimeout: '120s',
}

const fanoutLatency = new Trend('fanout_latency', true)
const received = new Counter('flares_received')
const sent = new Counter('flares_sent')
const createFailed = new Rate('create_failed')
const stompConnected = new Counter('stomp_connected')
const wsErrors = new Counter('ws_errors')

/** 개발용 로그인(local 프로파일)으로 토큰을 받는다. 리다이렉트 주소의 accessToken을 꺼낸다. */
function login(nickname) {
  const res = http.get(`${BASE}/api/dev/login?nickname=${encodeURIComponent(nickname)}`, { redirects: 0 })
  const location = res.headers.Location || res.headers.location || ''
  const match = /accessToken=([^&]+)/.exec(location)
  if (!match) throw new Error(`로그인 실패: ${nickname} status=${res.status}`)
  return decodeURIComponent(match[1])
}

export function setup() {
  const subscriberToken = login('lt-sub')
  const publisherTokens = []
  for (let i = 0; i < PUBLISHERS; i++) publisherTokens.push(login(`lt-pub-${i}`))
  return { subscriberToken, publisherTokens }
}

const NUL = '\u0000'

function frame(command, headers, body = '') {
  const lines = Object.entries(headers).map(([k, v]) => `${k}:${v}`)
  return `${command}\n${lines.join('\n')}\n\n${body}${NUL}`
}

export function subscribe(data) {
  const vuIndex = exec.scenario.iterationInTest
  const count = Math.min(SOCKETS_PER_VU, SUBS - vuIndex * SOCKETS_PER_VU)
  const closeAt = WARMUP + HOLD + TAIL

  for (let i = 0; i < count; i++) {
    // 한꺼번에 붙으면 접속 폭주 자체를 재게 된다. 워밍업 시간의 절반에 걸쳐 고르게 붙인다.
    const delayMs = Math.floor(((vuIndex * SOCKETS_PER_VU + i) / SUBS) * (WARMUP * 500))
    const sampled = (vuIndex * SOCKETS_PER_VU + i) % LATENCY_SAMPLE_EVERY === 0
    setTimeout(() => open(data.subscriberToken, closeAt * 1000 - delayMs, sampled), delayMs)
  }
}

function open(token, lifeMs, sampled) {
  const ws = new WebSocket(WS_URL)
  let pending = 0
  const flush = () => {
    if (pending > 0) received.add(pending)
    pending = 0
  }
  const flusher = setInterval(flush, 1000)
  ws.onopen = () => {
    ws.send(frame('CONNECT', { 'accept-version': '1.2', 'heart-beat': '0,0', Authorization: `Bearer ${token}` }))
  }
  ws.onmessage = (event) => {
    const text = String(event.data)
    if (text.startsWith('CONNECTED')) {
      stompConnected.add(1)
      ws.send(frame('SUBSCRIBE', { id: 'flares', destination: '/topic/flares' }))
      return
    }
    if (!text.startsWith('MESSAGE')) return
    const now = Date.now()
    // 측정 표식은 어느 구독자든 같다. 표본 구독자가 아니면 세기만 한다.
    // JSON 전체를 풀지 않는다. 구독자 수천 명 × 초당 수 건이면 해석 비용만으로 측정 장비의 CPU가 먼저 찬다.
    // 공감·만료 같은 상태 변경도 같은 주제로 온다. 이 측정이 등록한 새 플레어(제목 표식)만 센다.
    const at = text.indexOf(`"title":"${MARK}`)
    if (at < 0) return
    pending++
    if (!sampled) return
    const start = at + `"title":"`.length + MARK.length
    const sentAt = Number(text.slice(start, text.indexOf('"', start)))
    if (!Number.isFinite(sentAt)) return
    fanoutLatency.add(now - sentAt)
  }
  ws.onerror = () => wsErrors.add(1)
  setTimeout(() => {
    clearInterval(flusher)
    flush()
    ws.close()
  }, lifeMs)
}

export function publish(data) {
  const tokens = data.publisherTokens
  const token = tokens[exec.scenario.iterationInTest % tokens.length]
  const payload = JSON.stringify({
    title: `${MARK}${Date.now()}`,
    content: '부하 측정',
    category: 'ETC',
    // 한국 안쪽. 국가 판정(PostGIS)이 운영의 대부분 등록과 같은 경로(국경 안)를 지나게 한다.
    latitude: 35.2 + Math.random() * 2.5,
    longitude: 126.8 + Math.random() * 2.2,
  })
  const res = http.post(`${BASE}/api/flares`, payload, {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    tags: { name: 'create' },
  })
  const ok = res.status === 200 || res.status === 201
  createFailed.add(!ok)
  if (ok) sent.add(1)
}
