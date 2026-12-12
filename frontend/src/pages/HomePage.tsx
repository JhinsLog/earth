import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import HomeGlobe, { type HandoffView } from '../components/globe/HomeGlobe'
import { DRAFT_MIN_ZOOM, GLOBE_TRANSITION_MS } from '../components/globe/constants'

/** 라스 홈 캔버스의 페이드인 시간. HomeGlobe.css의 `.home-globe__canvas { transition }`과 맞춘다. */
const HOME_GLOBE_FADE_MS = 800
/** 라스 홈이 끝내 준비되지 않을 때 지도를 내리는 시한. 지도의 같은 안전장치(MapGlobe reveal 5초)와 맞춘다. */
const GLOBE_READY_TIMEOUT_MS = 5000
import Navbar from '../components/layout/Navbar'
import FlareDetailPanel from '../components/panel/FlareDetailPanel'
import CreateFlareModal from '../components/panel/CreateFlareModal'
import { useFlareStore } from '../store/flareStore'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useBlockStore } from '../store/blockStore'
import { useQuakes } from '../hooks/useQuakes'
import SettingsMenu from '../components/settings/SettingsMenu'
import FilterMenu from '../components/filter/FilterMenu'
import OnceTip from '../components/tip/OnceTip'
import PlaceSearch from '../components/search/PlaceSearch'
import { markTipSeen } from '../components/tip/tipStorage'
import { useDraftFlares } from '../hooks/useDraftFlares'
import { useMyLocation } from '../hooks/useMyLocation'
import { api } from '../lib/api'
import { onReconnect } from '../lib/ws'
import { approximateLongitudeFromTimezone, detectApproximateLocation, type GeoPoint } from '../lib/geolocate'
import { isNoticeOrigin, isOpenQuestion } from '../types'
import type { EarthUser, Flare, FlareCategory, FlareOrigin, PlaceResult } from '../types'
import { trackAction } from '../lib/telemetry'
import './HomePage.css'

// 첫 화면은 홈 라스(three)고 지도(MapLibre, 번들의 큰 몫)는 지구를 클릭해 들어갈 때만 필요하다.
// 따로 떼어 내 첫 로딩에서 빼고, 들어갈 때 내려받는다.
const MapGlobe = lazy(() => import('../components/globe/MapGlobe'))

/** 남은 시간을 m:ss 형태로. */
function formatRemaining(ms: number | null): string {
  if (ms == null) return ''
  const totalSeconds = Math.ceil(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

// 달빛 조작 안내. 마우스가 없는 기기(휴대폰·태블릿)는 우클릭 대신 옵션의 달빛 막대를 안내한다(길게 누르기도 남아 있다).
// 길게 눌러 비추면 보려는 자리가 손가락에 가렸다.
const TOUCH_DEVICE = window.matchMedia('(pointer: coarse)').matches
const FLASHLIGHT_HINT = TOUCH_DEVICE ? (
  <><strong>옵션 › 달빛</strong>으로 밝혀 보기</>
) : (
  <><strong>우클릭</strong>으로 비춰 보기</>
)

/** 옵션 스위치로 주체별 플레어를 거른다. 사용자 플레어는 늘 보인다. API는 V15 전 값이라 공공 정보로 본다. */
function originShown(origin: FlareOrigin, publicFlares: boolean, noticeFlares: boolean): boolean {
  if (isNoticeOrigin(origin)) return noticeFlares
  if (origin === 'PUBLIC' || origin === 'API') return publicFlares
  return true
}

interface FlareFilter {
  publicFlares: boolean
  noticeFlares: boolean
  questionFlares: boolean
  hiddenCategories: FlareCategory[]
}

/**
 * 필터(D-31, D-32)를 통과하는가. 분류와 출처를 따로 거른다 — 둘 다 켜져 있어야 보인다. 그래서 '사고'를 끄면 사람이 남긴 사고와
 * 공공 정보 교통사고가 함께 사라지고, '공공 정보'를 끄면 공공 정보가 분류와 상관없이 사라진다. 답을 기다리는 질문은 분류를
 * 고르지 않았을 수 있어(기타) '질문' 스위치만 따른다. 위치만 받는 플레어(restricted)는 분류·출처를 모르므로 남긴다.
 */
function passesFilter(flare: Flare, f: FlareFilter): boolean {
  if (isOpenQuestion(flare)) return f.questionFlares
  if (flare.restricted) return true
  if (!originShown(flare.origin, f.publicFlares, f.noticeFlares)) return false
  return !f.hiddenCategories.includes(flare.category)
}

export default function HomePage() {
  const {
    flares,
    selectedFlareId,
    selectionToken,
    loadFlares,
    selectFlare,
    subscribeRealtime,
    reloadAfterReconnect,
    addOrUpdate,
    pruneExpired,
  } = useFlareStore()
  const { accessToken, user, setUser } = useAuthStore()
  const publicFlares = useSettingsStore((s) => s.publicFlares)
  const noticeFlares = useSettingsStore((s) => s.noticeFlares)
  const questionFlares = useSettingsStore((s) => s.questionFlares)
  const hiddenCategories = useSettingsStore((s) => s.hiddenCategories)
  // 화면에서만 거른다(docs/decisions.md). 제한 응답은 출처를 담지 않으므로 스위치와 무관하게 남는다.
  const blockedIds = useBlockStore((s) => s.blockedIds)
  // 차단한 사람의 플레어도 여기서 거른다. 실시간으로 온 것과 REST로 받은 것이 모두 이 목록을 거친다.
  // 제한 응답(비로그인)에는 작성자가 없지만, 차단은 로그인해야 쓸 수 있어 상관없다.
  // 필터로 숨긴 수도 함께 센다. 숨긴 것이 있다고 알리지 않으면 "아무 일도 없네"로 오해한다. 차단한 사람의 것은 세지 않는다.
  const { visibleFlares, hiddenByFilter } = useMemo(() => {
    const filter = { publicFlares, noticeFlares, questionFlares, hiddenCategories }
    const visible: Flare[] = []
    let hidden = 0
    for (const e of flares) {
      if (!e.restricted && blockedIds.has(e.authorId)) continue
      if (passesFilter(e, filter)) visible.push(e)
      else hidden++
    }
    return { visibleFlares: visible, hiddenByFilter: hidden }
  }, [flares, publicFlares, noticeFlares, questionFlares, hiddenCategories, blockedIds])
  // 기상청 지진 통보. 사람이 남기는 플레어가 아니라 공공 자료라 '공공 정보' 스위치를 함께 따른다.
  const quakes = useQuakes(publicFlares)
  const { drafts, addDraft, removeDraft, soonestRemainingMs } = useDraftFlares()
  // 내 위치는 여기서만 소유하고 필요한 두 곳에만 내려보낸다. 서버로는 나가지 않는다.
  const { myLocation, locating, locateError, locate } = useMyLocation()

  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null)
  /** 검색한 곳(D-34). 지도가 그리고 그리로 이동한다. 라스 홈에서 검색하면 지도로 들어가 그린다. */
  const [place, setPlace] = useState<PlaceResult | null>(null)
  const [initialFocusLatLng, setInitialFocusLatLng] = useState<GeoPoint | null>(null)
  const [loginHint, setLoginHint] = useState<string | null>(null)
  /** 지도가 손전등을 쓸 수 있는 배율인지. 안내 문구를 플레어 남기기와 비춰 보기 중에서 고른다. */
  const [flashlightZoom, setFlashlightZoom] = useState(false)
  const loginHintTimerRef = useRef<number | undefined>(undefined)
  const flashLoginHint = (message: string) => {
    window.clearTimeout(loginHintTimerRef.current)
    setLoginHint(message)
    loginHintTimerRef.current = window.setTimeout(() => setLoginHint(null), 3000)
  }

  // 첫 화면은 감상용 라스(HomeGlobe), 확대하면 탐색용 지도(MapGlobe)로 들어간다.
  // 로그인하고 돌아온 경우(OAuthRedirectPage가 state.enter를 붙인다)는 라스를 건너뛴다.
  const location = useLocation()
  const navigate = useNavigate()
  const [view, setView] = useState<'globe' | 'map'>(
    (location.state as { enter?: boolean } | null)?.enter ? 'map' : 'globe',
  )
  // state.enter는 한 번 읽고 지운다. 라우터 state는 브라우저 기록(history.state)에 남아 새로고침해도 그대로라,
  // 지우지 않으면 로그인한 뒤로는 새로고침할 때마다 첫 화면을 건너뛰고 지도로 들어갔다(2026-11-08).
  useEffect(() => {
    if ((location.state as { enter?: boolean } | null)?.enter) {
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location.state, location.pathname, navigate])
  // 교차 페이드 동안 사라지는 쪽도 잠깐 남겨 둔다. 그 뒤 언마운트해 WebGL 컨텍스트를 하나만 유지한다.
  const [leaving, setLeaving] = useState<'globe' | 'map' | null>(null)
  const leavingTimerRef = useRef<number | undefined>(undefined)
  /** 라스를 확대해 들어왔을 때 지도가 이어받을 화면. 있으면 지도는 어디로도 날아가지 않고 그 자리에서 시작한다. */
  const [enterView, setEnterView] = useState<HandoffView | null>(null)
  /** 지도에서 축소해 돌아왔을 때 홈 라스가 이어받을 화면. 없으면 처음 화면(globeCenter, 배율 1)으로 시작한다. */
  const [returnView, setReturnView] = useState<HandoffView | null>(null)
  const [globeCenter] = useState<GeoPoint>(() => ({ latitude: 20, longitude: approximateLongitudeFromTimezone() }))

  // 지도로 들어갈 때는 지도가 준비될 때까지(타일 도착) 라스를 그대로 두고 지도는 숨겨 둔다.
  // 바로 겹쳐 바꾸면 그 사이 빈 우주만 보이는 순간이 생긴다(지도는 준비 전엔 투명하다).
  const [waitingForMap, setWaitingForMap] = useState(false)
  // 지도의 준비 알림은 등록 시점의 콜백으로 오므로 최신 대기 여부는 ref로 읽는다.
  const waitingForMapRef = useRef(false)
  const setWaiting = (waiting: boolean) => {
    waitingForMapRef.current = waiting
    setWaitingForMap(waiting)
  }
  // 지도에서 돌아올 때도 같다: 새로 뜬 라스 홈은 텍스처가 올라오기 전까지 투명하다. 그 전에 지도를 치우면 별만 남는
  // 순간이 생겨 경계에서 뚝 끊겨 보였다. 라스 홈이 준비되고 페이드인(HOME_GLOBE_FADE_MS)이 끝난 뒤에 지도를 내린다.
  const waitingForGlobeRef = useRef(false)
  // 전환을 시작한 시각. 들어간 쪽이 준비되기까지 걸린 시간을 행동 로그로 남겨, 경계의 지연을 기기별 숫자로 본다.
  const switchStartedAtRef = useRef(0)
  const recordSwitchReady = (to: 'globe' | 'map') =>
    trackAction('view.ready', { to, ms: Math.round(performance.now() - switchStartedAtRef.current) })
  const handleGlobeReady = () => {
    if (!waitingForGlobeRef.current) return
    waitingForGlobeRef.current = false
    recordSwitchReady('globe')
    window.clearTimeout(leavingTimerRef.current)
    leavingTimerRef.current = window.setTimeout(() => setLeaving(null), HOME_GLOBE_FADE_MS)
  }

  const handleMapReady = () => {
    if (!waitingForMapRef.current) return
    recordSwitchReady('map')
    setWaiting(false)
    window.clearTimeout(leavingTimerRef.current)
    leavingTimerRef.current = window.setTimeout(() => setLeaving(null), GLOBE_TRANSITION_MS)
  }

  // 전환할 때마다 들어가는 쪽을 새 인스턴스로 띄운다. 빠지는 쪽이 아직 사라지는 중(GLOBE_TRANSITION_MS)에 되돌아오면
  // React가 그 인스턴스를 그대로 다시 쓰는데, 지도는 '준비됨' 알림을 처음 한 번만 보내므로 다시 기다리던 화면이 영영
  // 풀리지 않았다(라스는 조작 막힘, 지도는 투명 — 휠로 확대·축소를 빠르게 오가면 재현, 2026-11-07). 라스도 이미
  // 넘겨준(handedOff) 상태와 처음 화면 값을 들고 있어 같은 문제가 있다. 키를 바꾸면 이전 것은 내려가고 새로 시작한다.
  const [globeKey, setGlobeKey] = useState(0)
  const [mapKey, setMapKey] = useState(0)

  const switchView = (next: 'globe' | 'map') => {
    if (next === view) return
    switchStartedAtRef.current = performance.now()
    window.clearTimeout(leavingTimerRef.current)
    setLeaving(view)
    if (next === 'map') setMapKey((key) => key + 1)
    else setGlobeKey((key) => key + 1)
    if (next === 'map') {
      waitingForGlobeRef.current = false
      setWaiting(true)
      setView(next)
      return
    }
    setWaiting(false)
    setView(next)
    // 라스 홈의 준비 알림(handleGlobeReady)을 기다린다. 끝내 오지 않아도(텍스처 실패 등) 지도가 영영 남지 않게 안전장치를 둔다.
    waitingForGlobeRef.current = true
    leavingTimerRef.current = window.setTimeout(() => {
      waitingForGlobeRef.current = false
      setLeaving(null)
    }, GLOBE_READY_TIMEOUT_MS)
  }
  useEffect(() => () => window.clearTimeout(leavingTimerRef.current), [])
  // 라스↔지도 전환. 화면이 굳는 문제가 전환 직후에 몰렸으므로, 오류 로그와 시간순으로 맞춰 보려고 남긴다.
  useEffect(() => trackAction(view === 'map' ? 'view.map' : 'view.globe'), [view])

  // 비로그인도 그대로 들어간다. 다른 나라 플레어는 서버가 위치만 내려 주고 상세 요청은 거부하므로(restricted, 403),
  // 입구에서 로그인을 물을 이유가 없다. 로그인은 오른쪽 위 버튼으로 한다(D-8: 제한은 상세만).
  const handleGlobeZoomEnter = (view: HandoffView) => {
    setEnterView(view)
    switchView('map')
  }

  // 검색은 지도에서 그린다. 라스 홈이면 그 자리(접속 위치)로 날아가지 않고 바로 검색한 곳으로 들어간다(initialFocusLatLng를 막는다).
  const handlePlaceSelect = (next: PlaceResult) => {
    setPlace(next)
    if (view === 'globe') {
      setEnterView(null)
      switchView('map')
    }
  }

  // 로고로 돌아갈 때는 view 없이 처음 화면으로 돌아간다.
  const exitToGlobe = (view: HandoffView | null) => {
    setReturnView(view)
    setPlace(null)
    selectFlare(null)
    setSelectedDraftId(null)
    switchView('globe')
  }

  // 만료 전파는 WebSocket으로 오지만, 연결이 끊겼다 붙는 사이의 메시지는 재생되지
  // 않는다(STOMP는 놓친 메시지를 다시 주지 않는다). 재연결 때 목록을 다시 받지만, 그 전에도
  // 수명이 다한 플레어가 화면에 남지 않도록 클라이언트에서 주기적으로 걷어낸다.
  useEffect(() => {
    const id = window.setInterval(pruneExpired, 1000)
    return () => window.clearInterval(id)
  }, [pruneExpired])

  // 끊긴 동안 생기거나 사라진 플레어는 실시간으로 다시 오지 않으므로 재연결되면 목록을 다시 받는다.
  useEffect(() => onReconnect(() => void reloadAfterReconnect().catch(() => {})), [reloadAfterReconnect])

  useEffect(() => {
    detectApproximateLocation().then(setInitialFocusLatLng)
  }, [])

  // 로그인 여부에 따라 받을 수 있는 범위가 다르다(비로그인은 접속 국가의 플레어만 상세).
  // 로그인·로그아웃하면 목록을 다시 받고 실시간 구독도 그 범위에 맞게 다시 맺는다.
  useEffect(() => {
    let cancelled = false
    let unsubscribe: (() => void) | null = null
    loadFlares()
    const viewerCountry = accessToken
      ? Promise.resolve(null)
      : api
          .get<{ countryCode: string | null }>('/api/geo/me')
          .then(({ data }) => data.countryCode)
          .catch(() => null)
    viewerCountry
      .then((country) => subscribeRealtime({ loggedIn: !!accessToken, country }))
      .then((fn) => {
        if (cancelled) fn()
        else unsubscribe = fn
      })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken])

  useEffect(() => {
    if (!accessToken) {
      setUser(null)
      useBlockStore.getState().clear()
      return
    }
    useBlockStore.getState().load().catch(() => {})
    api.get<EarthUser>('/api/users/me').then(({ data }) => setUser(data))
  }, [accessToken, setUser])

  const found = visibleFlares.find((e) => e.id === selectedFlareId)
  const selectedFlare = found && !found.restricted ? found : null

  const handleSelect = (id: number | null) => {
    const target = id == null ? null : visibleFlares.find((e) => e.id === id)
    // 위치만 아는 플레어는 서버가 상세를 주지 않는다(403). 열지 않고 이유를 알려 준다.
    if (target?.restricted) {
      flashLoginHint('로그인하면 다른 나라의 플레어도 자세히 볼 수 있습니다')
      return
    }
    if (id != null) trackAction('flare.open', { flareId: id })
    selectFlare(id)
  }
  // 수명이 다해 목록에서 빠지면 selectedDraft도 자연히 null이 되어 모달이 닫힌다.
  const selectedDraft = drafts.find((d) => d.id === selectedDraftId) ?? null

  const handleDraftCreate = (latitude: number, longitude: number, zoom: number) => {
    if (!user) {
      flashLoginHint('플레어를 남기려면 로그인이 필요합니다')
      return
    }
    if (zoom < DRAFT_MIN_ZOOM) {
      flashLoginHint('더 확대해야 플레어를 남길 수 있습니다')
      return
    }
    trackAction('flare.draft')
    // 지도 말풍선이 알려 준 것을 해 봤으니 다시 띄우지 않는다.
    markTipSeen('map')
    // 찍자마자 입력창을 연다. 예전엔 점만 찍히고 그 점을 다시 눌러야 열려, 처음 쓰는 사람은 다음에 할 일을 몰랐다
    // (2026-11-20). 취소로 닫아도 임시 플레어는 수명(5분) 동안 남아 다시 눌러 이어 쓸 수 있다.
    const draft = addDraft(latitude, longitude)
    selectFlare(null)
    setSelectedDraftId(draft.id)
  }

  // 이 화면의 우클릭은 플레어 남기기와 달빛 비춰 보기다. 지도·라스는 각자 브라우저 메뉴를 막지만, 이벤트가 그쪽에
  // 닿지 않으면(위에 겹친 요소에서 눌린 경우 등) 크롬 메뉴가 떴다(2026-11-08). 그래서 페이지 전체에서 막는다.
  // 글을 입력하거나 복사하려는 경우(입력창 안, 글자를 선택한 상태)는 브라우저 메뉴를 그대로 둔다.
  const blockBrowserMenu = (e: { target: EventTarget; preventDefault: () => void }) => {
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]')) return
    if (window.getSelection()?.toString()) return
    e.preventDefault()
  }

  return (
    <div className={`home${selectedFlare ? ' home--panel-open' : ''}`} onContextMenu={blockBrowserMenu}>
      <Navbar
        onBrandClick={() => exitToGlobe(null)}
      />

      {(view === 'globe' || leaving === 'globe') && (
        <div
          className={`home__layer${view === 'globe' ? ' home__layer--in' : waitingForMap ? ' home__layer--hold' : ' home__layer--out'}`}
        >
          <HomeGlobe
            key={globeKey}
            flares={visibleFlares}
            quakes={quakes}
            center={initialFocusLatLng ?? globeCenter}
            initialView={returnView}
            onZoomEnter={handleGlobeZoomEnter}
            onContextLost={() => setGlobeKey((key) => key + 1)}
            onReady={handleGlobeReady}
          />
        </div>
      )}

      <PlaceSearch active={place} onSelect={handlePlaceSelect} onClear={() => setPlace(null)} />

      {/*
        옵션은 지구본을 어떻게 볼지 정하는 조작이라 상단바(계정 자리)가 아니라 오른쪽 아래 지구본 조작 자리에 둔다
        (지도 앱의 레이어 단추 관례, 휴대폰 엄지가 닿는 자리). 라스와 지도에서 같은 자리이고, 지도에서는 '내 위치'가 그 위에 쌓인다.
      */}
      <div className="home__options">
        <FilterMenu hiddenCount={hiddenByFilter} />
        <SettingsMenu />
      </div>

      {view === 'globe' && (
        <div className="home__hint">
          지구를 <strong>확대</strong>해 들어가 보세요
          {/* 휴대폰은 문구가 길면 화면 폭(390px)을 넘는다. 달빛 안내는 지도에 들어간 뒤 보여 준다. */}
          {!TOUCH_DEVICE && <> · 밤 지역은 {FLASHLIGHT_HINT}</>}
        </div>
      )}

      {(view === 'map' || leaving === 'map') && (
        <div
          className={`home__layer${view === 'map' ? (waitingForMap ? ' home__layer--waiting' : ' home__layer--in') : ' home__layer--out'}`}
        >
          <Suspense fallback={null}>
            <MapGlobe
              key={mapKey}
              onViewportChange={loadFlares}
              flares={visibleFlares}
              quakes={quakes}
              selectedFlareId={selectedFlareId}
              selectionToken={selectionToken}
              onSelect={handleSelect}
              draftFlares={drafts}
              onDraftCreate={handleDraftCreate}
              onDraftSelect={(id) => {
                selectFlare(null)
                setSelectedDraftId(id)
              }}
              onDraftRemove={(id) => {
                removeDraft(id)
                setSelectedDraftId((current) => (current === id ? null : current))
              }}
              initialFocusLatLng={enterView || place ? null : initialFocusLatLng}
              initialView={enterView}
              onZoomOutToHome={exitToGlobe}
              onReady={handleMapReady}
              onContextLost={exitToGlobe}
              onFlashlightZoomChange={setFlashlightZoom}
              place={place}
              myLocation={myLocation}
              locating={locating}
              locateError={locateError}
              onLocateRequest={locate}
            />
          </Suspense>
        </div>
      )}

      {/*
        지도에 처음 들어왔을 때 한 번(OnceTip). 어떻게 남기고 어떻게 보는지는 화면만 봐서는 알 수 없다. 첫 방문에 전체
        사용법을 늘어놓는 대신 필요한 순간에만 알린다. 패널·등록 창이 열려 있으면 가리지 않게 접어 둔다.
      */}
      {view === 'map' && !waitingForMap && !selectedFlare && !selectedDraft && (
        <OnceTip id="map" floating>
          지도를 확대한 뒤 그 자리를 <strong>{TOUCH_DEVICE ? '길게 누르면' : '우클릭하면'}</strong> 플레어나 질문을
          남길 수 있습니다. 빛나는 점을 누르면 내용과 대화가 열립니다.
          {!user && ' 남기려면 로그인이 필요합니다.'}
        </OnceTip>
      )}

      {loginHint && (
        <div className="home__hint home__hint--warn">{loginHint}</div>
      )}

      {view === 'map' && !loginHint && (user || flashlightZoom) && (
        <div className="home__hint">
          {drafts.length === 0 && flashlightZoom ? (
            <>밤 지역은 {FLASHLIGHT_HINT}</>
          ) : drafts.length === 0 ? (
            <>확대한 뒤 <strong>우클릭</strong>해 플레어를 남겨보세요</>
          ) : (
            <>
              임시 플레어 {drafts.length}개 · 클릭해 내용 입력, <strong>우클릭</strong>하면 삭제
              <span className="home__hint-timer">{formatRemaining(soonestRemainingMs)} 후 사라짐</span>
            </>
          )}
        </div>
      )}

      {selectedFlare && (
        <FlareDetailPanel
          key={selectedFlare.id}
          flare={selectedFlare}
          onClose={() => selectFlare(null)}
          onConfirmed={addOrUpdate}
        />
      )}

      {selectedDraft && (
        <CreateFlareModal
          latitude={selectedDraft.latitude}
          longitude={selectedDraft.longitude}
          onClose={() => setSelectedDraftId(null)}
          onDelete={() => {
            removeDraft(selectedDraft.id)
            setSelectedDraftId(null)
          }}
          onCreated={(flare) => {
            // 서버에 등록됐으니 임시 플레어는 걷어내고 실제 플레어로 대체한다.
            removeDraft(selectedDraft.id)
            setSelectedDraftId(null)
            addOrUpdate(flare)
            selectFlare(flare.id)
          }}
        />
      )}
    </div>
  )
}
