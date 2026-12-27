// 플레어 등록 응답 시간. 구독자 없이 등록만 일정 속도로 보낸다.
// 지역 구독 수(seed-subscriptions.sql로 채운다)를 바꿔 가며 같은 조건으로 재서, 등록 경로가 데이터 양에 따라
// 어떻게 느려지는지 본다.
//
//   RATE        초당 등록 수
//   HOLD        측정 시간(초)
//   PUBLISHERS  등록에 쓰는 계정 수
import http from 'k6/http'
import { Rate } from 'k6/metrics'
import exec from 'k6/execution'

const BASE = __ENV.BASE || 'http://backend:8080'
const RATE = Number(__ENV.RATE || 5)
const HOLD = Number(__ENV.HOLD || 60)
const PUBLISHERS = Number(__ENV.PUBLISHERS || 50)

export const options = {
  scenarios: {
    publishers: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${HOLD}s`,
      preAllocatedVUs: Math.max(10, RATE * 2),
      maxVUs: Math.max(50, RATE * 10),
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  setupTimeout: '120s',
}

const createFailed = new Rate('create_failed')

function login(nickname) {
  const res = http.get(`${BASE}/api/dev/login?nickname=${encodeURIComponent(nickname)}`, { redirects: 0 })
  const match = /accessToken=([^&]+)/.exec(res.headers.Location || res.headers.location || '')
  if (!match) throw new Error(`로그인 실패: ${nickname} status=${res.status}`)
  return decodeURIComponent(match[1])
}

export function setup() {
  const tokens = []
  for (let i = 0; i < PUBLISHERS; i++) tokens.push(login(`lt-pub-${i}`))
  return { tokens }
}

export default function (data) {
  const token = data.tokens[exec.scenario.iterationInTest % data.tokens.length]
  const res = http.post(
    `${BASE}/api/flares`,
    JSON.stringify({
      title: `lt:${Date.now()}`,
      content: '부하 측정',
      category: 'ETC',
      latitude: 35.2 + Math.random() * 2.5,
      longitude: 126.8 + Math.random() * 2.2,
    }),
    { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, tags: { name: 'create' } },
  )
  createFailed.add(res.status !== 200 && res.status !== 201)
}
