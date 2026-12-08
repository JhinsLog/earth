import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { trackAction } from '../../lib/telemetry'
import { GUIDE_OPEN_EVENT } from './openGuide'
import './Guide.css'

/**
 * 처음 온 사람을 위한 가이드(코치 마크). 화면을 흐리게 덮고, 설명하는 단추가 있으면 그 자리만 뚫어 비춘다.
 *
 * - 처음 방문할 때 한 번 자동으로 뜬다. 본 것은 브라우저에만 기억한다(서버로 보내지 않는다). 저장이 막힌 브라우저에서는
 *   방문할 때마다 뜰 수 있지만, 가이드가 안 뜨는 것보다 낫다.
 * - 옵션의 '가이드'로 언제든 다시 연다(openGuide 이벤트).
 * - 조작이 기기마다 다르다(우클릭 ↔ 길게 누르기, 휠 ↔ 두 손가락). 문구를 기기별로 따로 둔다.
 */

const SEEN_KEY = 'earth.guide.seen.v1'
/** 첫 화면의 라스가 그려진 뒤 띄운다. 빈 화면 위에 설명부터 뜨면 무엇을 설명하는지 보이지 않는다. */
const AUTO_OPEN_DELAY_MS = 1200
/** 비추는 자리를 단추보다 이만큼 넓게 뚫는다. */
const SPOT_PADDING_PX = 8

const TOUCH = window.matchMedia('(pointer: coarse)').matches

interface Step {
  title: string
  body: ReactNode
  /** 비출 요소. 없거나 화면에 없으면 가운데에 카드만 띄운다. */
  target?: string
  /** 대상이 화면에 없으면 이 단계를 건너뛴다(예: 이미 로그인해 로그인 단추가 없을 때). */
  requiresTarget?: boolean
}

const STEPS: Step[] = [
  {
    title: 'Earth',
    body: <>지금 지구 곳곳에서 일어나는 일을 <strong>플레어</strong>로 남기고, 그 자리에 있는 사람들과 대화하는 곳입니다.</>,
  },
  {
    title: '라스 맵',
    body: TOUCH ? (
      <>지구를 <strong>두 손가락으로 벌려</strong> 확대하면 지도로 들어갑니다. 오므려 축소하면 지구로 돌아옵니다.</>
    ) : (
      <>지구를 <strong>마우스 휠</strong>로 확대하면 지도로 들어갑니다. 축소하면 지구로 돌아옵니다.</>
    ),
  },
  {
    title: '플레어',
    body: TOUCH ? (
      <>지도를 충분히 확대한 뒤 그 자리를 <strong>길게 누르면</strong> 플레어를 남길 수 있습니다. 화재·사고처럼 지금 보고 있는 일을 짧게 적어 주세요.</>
    ) : (
      <>지도를 충분히 확대한 뒤 그 자리를 <strong>우클릭</strong>하면 플레어를 남길 수 있습니다. 화재·사고처럼 지금 보고 있는 일을 짧게 적어 주세요.</>
    ),
  },
  {
    title: '질문',
    body: <>무슨 일인지 궁금하면 같은 방법으로 열고 <strong>질문</strong>을 고르세요. 지도에 '?'가 뜨고, "도움이 됐어요"를 받은 답변이 플레어가 됩니다.</>,
  },
  {
    title: '대화와 확인',
    body: <>빛나는 플레어를 누르면 내용과 대화방이 열립니다. <strong>나도 봤어요 · 끝났어요 · 사실과 달라요</strong>로 현장 상황을 함께 확인합니다.</>,
  },
  {
    title: '옵션',
    target: '.settings__button',
    body: <>자전·달빛·도시 불빛·지하철 노선·공공 정보·축제 표시를 고릅니다. 이 가이드도 여기서 다시 볼 수 있습니다.</>,
  },
  {
    title: '로그인',
    target: '.navbar__login',
    requiresTarget: true,
    body: <>둘러보기는 로그인 없이 됩니다. 플레어·질문·대화는 로그인한 뒤에 쓸 수 있습니다.</>,
  },
]

function readSeen(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return false
  }
}

function writeSeen() {
  try {
    window.localStorage.setItem(SEEN_KEY, '1')
  } catch {
    // 저장이 막힌 브라우저. 다음 방문에 다시 뜰 뿐이다.
  }
}

interface Rect {
  top: number
  left: number
  width: number
  height: number
}

function rectOf(selector: string | undefined): Rect | null {
  if (!selector) return null
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return {
    top: r.top - SPOT_PADDING_PX,
    left: r.left - SPOT_PADDING_PX,
    width: r.width + SPOT_PADDING_PX * 2,
    height: r.height + SPOT_PADDING_PX * 2,
  }
}

/** 화면 전체에서 사각형 하나를 뚫은 모양. 흐림(backdrop-filter)이 그 자리만 빠진다. */
function holeClipPath(r: Rect): string {
  const L = `${r.left}px`
  const T = `${r.top}px`
  const R = `${r.left + r.width}px`
  const B = `${r.top + r.height}px`
  return `polygon(0 0, 0 100%, ${L} 100%, ${L} ${T}, ${R} ${T}, ${R} ${B}, ${L} ${B}, ${L} 100%, 100% 100%, 100% 0)`
}

export default function Guide() {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)

  // 열 때마다 지금 화면에 맞는 단계만 고른다(로그인했으면 로그인 단계는 빠진다).
  const [steps, setSteps] = useState<Step[]>(STEPS)
  const start = useCallback(() => {
    setSteps(STEPS.filter((s) => !s.requiresTarget || rectOf(s.target) != null))
    setIndex(0)
    setOpen(true)
  }, [])

  useEffect(() => {
    const onOpen = () => {
      trackAction('guide.open')
      start()
    }
    window.addEventListener(GUIDE_OPEN_EVENT, onOpen)
    let timer: number | undefined
    if (!readSeen()) timer = window.setTimeout(start, AUTO_OPEN_DELAY_MS)
    return () => {
      window.removeEventListener(GUIDE_OPEN_EVENT, onOpen)
      window.clearTimeout(timer)
    }
  }, [start])

  const step = steps[index]
  const last = index === steps.length - 1

  // 비출 자리는 화면 크기가 바뀌면 다시 잰다.
  useLayoutEffect(() => {
    if (!open || !step) return
    const measure = () => setRect(rectOf(step.target))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open, step])

  const close = useCallback(() => {
    writeSeen()
    trackAction('guide.close', { step: index, total: steps.length })
    setOpen(false)
  }, [index, steps.length])

  const next = useCallback(() => (last ? close() : setIndex((i) => i + 1)), [last, close])
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next()
      else if (e.key === 'ArrowLeft') prev()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close, next, prev])

  // 카드는 비추는 자리의 위나 아래, 대상이 없으면 가운데. 휴대폰은 늘 아래쪽 전체 폭이다(CSS).
  const cardStyle = useMemo(() => {
    if (!rect || TOUCH) return undefined
    const below = rect.top + rect.height / 2 < window.innerHeight / 2
    const right = Math.max(16, window.innerWidth - (rect.left + rect.width))
    return below
      ? { top: rect.top + rect.height + 12, right }
      : { bottom: window.innerHeight - rect.top + 12, right }
  }, [rect])

  if (!open || !step) return null

  return (
    <div className="guide" role="dialog" aria-modal="true" aria-label="가이드">
      <div className="guide__veil" style={rect ? { clipPath: holeClipPath(rect) } : undefined} />
      {rect && (
        <div
          className="guide__spot"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
        />
      )}
      <div
        className={`guide__card${rect && !TOUCH ? ' guide__card--anchored' : ''}`}
        style={cardStyle}
      >
        <div className="guide__head">
          <span className="guide__count">
            {index + 1} / {steps.length}
          </span>
          <button className="guide__x" onClick={close} aria-label="가이드 종료">
            ✕
          </button>
        </div>
        <h3 className="guide__title">{step.title}</h3>
        <p className="guide__body">{step.body}</p>
        <div className="guide__dots" aria-hidden="true">
          {steps.map((s, i) => (
            <span key={s.title} className={`guide__dot${i === index ? ' is-on' : ''}`} />
          ))}
        </div>
        <div className="guide__actions">
          {index > 0 && (
            <button className="guide__prev" onClick={prev}>
              이전
            </button>
          )}
          <button className="guide__next" onClick={next} autoFocus>
            {last ? '완료' : '다음'}
          </button>
        </div>
      </div>
    </div>
  )
}
