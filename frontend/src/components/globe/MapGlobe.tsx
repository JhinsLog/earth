import { useCallback, useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent, MapMouseEvent, MapTouchEvent } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  DARK_BASE_OPACITY,
  DARK_GATE_MAX_ZOOM,
  ESRI_GATE_MAX_ZOOM,
  ESRI_OPACITY,
  createEarthMapStyle,
} from './mapStyle'
import {
  FLARE_SPRITE_PIXEL_RATIO,
  createFlareBodyImage,
  createFlareSparkleImage,
  createSparkImage,
} from './flareTexture'
import { createDaylightLayer, isNight, lastNightTextureSize } from './mapDaylightLayer'
import { addSubwayLayer, ensureSubwayData, setSubwayVisible } from './subwayLayer'
import { QUAKES_SOURCE_ID, QUAKE_HIT_LAYER_ID, addQuakeLayers, animateQuakes, setQuakeData } from './mapQuakeLayer'
import { useSettingsStore } from '../../store/settingsStore'
import { MOON_CURSOR } from './moonCursor'
import Starfield from './Starfield'
import { detectLabelLanguage } from '../../lib/language'
import { destinationPoint, haversineDistanceKm } from '../../lib/geo'
import './GlobeHalo.css'
import {
  AUTO_ROTATE_DEGREES_PER_FRAME,
  AUTO_ROTATE_MAX_ZOOM,
  COUNTRY_FOCUS_ZOOM,
  COUNTRY_LABEL_MAX_DISTANCE_KM,
  DRAFT_FLARE_COLOR,
  FLARE_FOCUS_ZOOM,
  NATURAL_EVENT_FOCUS_ZOOM,
  FLARE_PANEL_WIDTH_PX,
  HOME_GLOBE_LONG_PRESS_MS,
  FLASHLIGHT_TOUCH_OFFSET_PX,
  HOME_GLOBE_LONG_PRESS_TOLERANCE_PX,
  INITIAL_ZOOM,
  MAP_DAYLIGHT_NONE_ZOOM,
  HOME_VIEW_MAX_ABS_LATITUDE,
  MAX_ZOOM,
  MIN_ZOOM,
  MY_LOCATION_APPROX_ZOOM,
  MY_LOCATION_COLOR,
  MY_LOCATION_MIN_ZOOM,
  MY_LOCATION_ZOOM,
  HOME_GLOBE_ENTER_ZOOM,
  homeGlobeRadiusPx,
  VIEWPORT_QUERY_DEBOUNCE_MS,
  VIEWPORT_QUERY_MIN_ZOOM,
} from './constants'
import {
  approximateLongitudeFromTimezone,
  type GeoPoint,
  type LocatedPoint,
} from '../../lib/geolocate'
import {
  ALL_FLARE_COLORS,
  FLARE_CATEGORY_LABEL,
  QUESTION_EMBER_DIM_COLOR,
  QUESTION_FLARE_COLOR,
  flareColor,
  isNoticeOrigin,
  isOpenQuestion,
  type DraftFlare,
  type Flare,
  type PlaceGeometry,
  type PlaceResult,
  type Quake,
} from '../../types'
import type { ViewportBounds } from '../../store/flareStore'
import type { HandoffView } from './HomeGlobe'
import { trackError } from '../../lib/telemetry'
import './MapGlobe.css'

const FLARES_SOURCE_ID = 'earth-flares-source'
const DRAFTS_SOURCE_ID = 'earth-drafts-source'
const FLARE_BODY_IMAGE_PREFIX = 'earth-flare-body-'
const FLARE_SPARKLE_IMAGE_PREFIX = 'earth-flare-sparkle-'
/** 플레어 색은 이것뿐이다. 색마다 스프라이트를 한 장씩 미리 올린다(flareTexture). */
const FLARE_COLORS = [...new Set([...ALL_FLARE_COLORS(), DRAFT_FLARE_COLOR])]
/** 반짝임 갱신 간격. 매 프레임 바꿀 만큼 빠른 변화가 아니고, 바꿀 때마다 레이어 스타일을 다시 계산한다. */
const TWINKLE_INTERVAL_MS = 50
/** 내 위치 표시. 이 좌표는 브라우저 안에만 머무르며 서버로 나가지 않는다. */
const MY_LOCATION_SOURCE_ID = 'earth-my-location-source'
// 지진(mapQuakeLayer)의 출처 표기. 지진 소스에 달아 MapLibre 출처 컨트롤에 함께 보인다.
const KMA_ATTRIBUTION =
  '지진: <a href="https://www.weather.go.kr/">기상청</a> · <a href="https://earthquake.usgs.gov/">USGS</a>(한반도 밖)'
const PARIS_EVENTS_ATTRIBUTION =
  '파리 행사: <a href="https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/">Ville de Paris</a> (<a href="https://opendatacommons.org/licenses/odbl/">ODbL</a>)' +
  ' · 화산: <a href="https://volcano.si.edu/reports_weekly.cfm">Global Volcanism Program, Smithsonian Institution</a> · USGS'
/** 공감이 이 수를 넘어도 플레어가 더 커지지는 않는다. 하나가 화면을 뒤덮지 않도록. */
const CONFIRM_BOOST_MAX = 10
/** 클릭 판정을 받는 레이어 — 넓은 오라와 중앙 코어만으로 충분하다. */
/** 답을 기다리는 질문의 불씨(D-28, D-32에서 '?'를 불씨로). 플레어 레이어와 같은 소스에서 question 속성으로 갈라 그린다. */
const QUESTION_IMAGE = 'earth-flare-question'
const QUESTION_HOT_IMAGE = 'earth-flare-question-hot'
const QUESTION_LAYER_ID = 'flares-question'
/** 질문 불씨의 밝은 쪽. 투명도를 흔들어 어두운 불씨(QUESTION_LAYER_ID) 위에서 색이 오가게 한다. 클릭은 아래 레이어가 받는다. */
const QUESTION_HOT_LAYER_ID = 'flares-question-hot'
const FLARE_CLICK_LAYER_IDS = ['flares-aura-layer', 'flares-body', QUESTION_LAYER_ID] as const
const DRAFT_CLICK_LAYER_IDS = ['drafts-aura-layer', 'drafts-body'] as const
/** 검색한 곳의 표시(D-34). 지역은 경계를 띠로, 장소는 반지름 circleRadiusM의 원으로. 플레어 아래에 깔아 플레어를 가리지 않는다. */
const PLACE_SOURCE_ID = 'earth-place-source'
const PLACE_FILL_LAYER_ID = 'place-fill'
const PLACE_GLOW_LAYER_ID = 'place-glow'
const PLACE_LINE_LAYER_ID = 'place-line'
/**
 * 띠 색. 플레어는 색으로 분류·활성도를 나타내므로 그 무지개에 없는 색을 쓴다 — 흰 선 + 화면 단추와 같은 하늘색 번짐.
 * 지도 앱의 분홍 띠는 화산(#e0007a)·군중(#c98bff) 플레어와 헷갈린다.
 */
const PLACE_LINE_COLOR = '#f4f8ff'
const PLACE_GLOW_COLOR = '#9fd6ff'
/** 지역으로 이동할 때의 최대 배율. 동 하나도 골목이 보일 만큼이면 충분하다. */
const PLACE_AREA_MAX_ZOOM = 15
/** 장소(원)로 이동할 때의 배율. 반지름 50m 원이 화면 가운데에 넉넉히 보인다. */
const PLACE_POINT_ZOOM = 16.5

/**
 * 화면에 보이는 지구 원판의 반지름(px). 중심에서 동쪽 대원을 따라 60~90° 떨어진 점들을 투영해 가장 먼 거리를
 * 쓴다. 원근 투영이라 테두리는 90°보다 조금 앞에 있고, 그 너머(뒷면) 점은 다시 안쪽으로 투영된다.
 */
/** 마지막 확대·축소 입력 뒤 자동 자전을 다시 시작하기까지 기다리는 시간. */
const ZOOM_INPUT_ROTATE_PAUSE_MS = 1000
const DAYLIGHT_LAYER_ID = 'daylight'
/** 휠·핀치 축소 입력 뒤 이 시간 안의 줌 변화까지 사용자의 축소로 본다. 휠 한 번의 확대·축소 애니메이션이 이 정도 걸린다. */
const ZOOM_OUT_INPUT_WINDOW_MS = 400
/**
 * 지도에서 축소해 이 배율(홈 라스 기준) 크기가 되면 홈 라스로 돌아간다. 들어가는 배율보다 조금 작게 둬서,
 * 돌아온 홈 라스가 같은 크기로 시작하면서도 곧바로 다시 지도로 넘어가지 않게 한다.
 */
const HOME_GLOBE_EXIT_ZOOM = HOME_GLOBE_ENTER_ZOOM * 0.98

function globeRadiusOnScreen(map: MapLibreMap): number {
  const center = map.getCenter()
  const origin = map.project(center)
  let max = 0
  for (let deg = 60; deg <= 90; deg += 0.5) {
    const point = destinationPoint(center.lat, center.lng, 90, deg)
    const p = map.project([point.lng, point.lat])
    max = Math.max(max, Math.hypot(p.x - origin.x, p.y - origin.y))
  }
  return max
}

/** 지구 원판이 이 반지름으로 보이도록 줌을 맞춘다. 반지름은 줌에 대해 거의 2^z로 커지므로 두 번 보정하면 충분하다. */
function matchGlobeRadius(map: MapLibreMap, radiusPx: number) {
  for (let i = 0; i < 2; i++) {
    const current = globeRadiusOnScreen(map)
    if (!(current > 0)) return
    map.jumpTo({ zoom: map.getZoom() + Math.log2(radiusPx / current) })
  }
}

interface Props {
  flares: Flare[]
  /** 기상청 지진 통보. 옵션의 '공공 정보'가 꺼져 있으면 빈 목록이 온다. */
  quakes: Quake[]
  selectedFlareId: number | null
  /** 값이 바뀔 때마다 선택된 플레어로 다시 확대한다. 같은 플레어를 다시 눌렀을 때도 동작하게 하는 장치. */
  selectionToken: number
  onSelect: (id: number | null) => void
  draftFlares: DraftFlare[]
  /** zoom은 찍은 순간의 줌. 너무 멀리서 찍었는지는 받는 쪽이 판단해 안내한다. */
  onDraftCreate: (latitude: number, longitude: number, zoom: number) => void
  onDraftSelect: (id: string) => void
  onDraftRemove: (id: string) => void
  initialFocusLatLng?: GeoPoint | null
  /**
   * 홈 라스를 확대해 들어왔을 때 이어받을 화면. 주면 그 지점을 중앙에, 지구가 같은 크기로 보이는 줌에서
   * 시작해 이어서 확대하는 것처럼 보이게 한다. 이때는 initialFocusLatLng로 날아가지 않는다(HomePage가 null로 준다).
   */
  initialView?: HandoffView | null
  /** 값이 바뀔 때마다 첫 화면(라스 전체)으로 되돌아간다. 로고 클릭용. */
  resetViewToken?: number
  /** 내 위치. HomePage의 useMyLocation이 소유하며 여기서는 표시와 이동에만 쓴다. */
  myLocation: LocatedPoint | null
  locating: boolean
  locateError: string | null
  /** "내 위치" 버튼을 눌렀을 때. 위치를 구해 돌려주면 그 지점으로 날아간다. */
  onLocateRequest: () => Promise<LocatedPoint | null>
  /** 지도가 멈췄을 때 화면 범위. VIEWPORT_QUERY_MIN_ZOOM 이상에서만 호출된다. */
  onViewportChange?: (bounds: ViewportBounds) => void
  /** 축소해 지구가 홈 라스가 넘어오던 크기가 됐을 때. 홈 라스가 같은 위치·크기로 이어받도록 화면을 넘긴다. */
  onZoomOutToHome?: (view: HandoffView) => void
  /** 스타일과 타일이 준비돼 화면에 나타났을 때. 홈 라스는 이때까지 남아 있다가 겹쳐 사라진다. */
  onReady?: () => void
  /** 그리기용 GPU 연결(WebGL 컨텍스트)을 잃었을 때. 지도는 다시 그릴 수 없으므로 그 자리의 화면을 넘겨 홈 라스로 돌아간다. */
  onContextLost?: (view: HandoffView) => void
  /** 손전등을 쓸 수 있는 배율(MAP_DAYLIGHT_NONE_ZOOM 미만)에 들어오거나 나갈 때. 안내 문구를 바꾸는 데 쓴다. */
  onFlashlightZoomChange?: (available: boolean) => void
  /** 검색한 곳(D-34). 바뀔 때마다 그곳을 그리고 화면을 맞춘다. null이면 지운다. */
  place?: PlaceResult | null
}

/** "2026. 11. 16. 10:15:03" — 보는 사람의 현지 시각. */
function formatQuakeTime(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
}

/**
 * 지진을 눌렀을 때의 내용. 발표 기관(기상청·USGS 등)의 값을 그대로 옮기고 우리 말로 바꾸거나 판단을 붙이지 않는다
 * (D-18: 한반도 인근은 기상청만, 같은 지진이면 기상청). 해외 기관의 위치 설명은 영어 원문이다.
 * 외부 글이라 HTML이 아니라 textContent로 넣는다.
 */
function quakePopupContent(quake: Quake): HTMLElement {
  const root = document.createElement('div')
  root.className = 'quake-popup__body'
  const line = (className: string, text: string) => {
    if (!text) return
    const el = document.createElement('div')
    el.className = className
    el.textContent = text
    root.appendChild(el)
  }
  line('quake-popup__title', quake.magnitude != null ? `규모 ${quake.magnitude}` : '지진')
  line('quake-popup__location', quake.location)
  line('quake-popup__row', `발생 ${formatQuakeTime(quake.occurredAt)}`)
  if (quake.depthKm != null) line('quake-popup__row', `깊이 ${quake.depthKm}km`)
  line('quake-popup__row', quake.intensity)
  line('quake-popup__remark', quake.remark)
  // 값이 없으면 기상청이다(출처 필드가 생기기 전의 응답).
  const source = quake.source ?? '기상청'
  line('quake-popup__source', `출처: ${source} (${formatQuakeTime(quake.announcedAt)} ${source === '기상청' ? '발표' : '갱신'})`)
  return root
}

/**
 * 마우스를 올렸을 때의 미리보기(D-31). 지도에는 플레어에 글자·그림을 붙이지 않으므로, 마우스가 있는 기기에서는 올려 보는 것으로
 * 무슨 일인지 먼저 알 수 있게 한다. 분류와 제목 한 줄만 보인다 — 내용과 대화는 눌러서 연다.
 * 사용자가 쓴 글이라 HTML이 아니라 textContent로 넣는다.
 */
function flarePreviewContent(flare: Flare): HTMLElement {
  const root = document.createElement('div')
  root.className = 'flare-preview__body'
  const line = (className: string, text: string) => {
    const el = document.createElement('div')
    el.className = className
    el.textContent = text
    root.appendChild(el)
  }
  if (flare.restricted) {
    line('flare-preview__kind', isOpenQuestion(flare) ? '질문' : '플레어')
    line('flare-preview__title', '로그인하면 자세히 볼 수 있습니다')
    return root
  }
  // 분류와 출처를 함께 보인다(예: "사고 · 공공 정보"). 사람이 본 것과 기관이 발표한 것은 믿을 근거가 달라 출처를 숨기지 않는다.
  const source =
    isNoticeOrigin(flare.origin) ? ' · 공식 안내' : flare.origin === 'PUBLIC' || flare.origin === 'API' ? ' · 공공 정보' : ''
  const kind = isOpenQuestion(flare) ? '질문' : FLARE_CATEGORY_LABEL[flare.category] + source
  line('flare-preview__kind', kind)
  line('flare-preview__title', flare.title)
  return root
}

/** 마우스를 올릴 수 있는 기기인가. 휴대폰·태블릿은 누르면 바로 패널이 열리니 미리보기가 필요 없다. */
const CAN_HOVER = window.matchMedia('(hover: hover) and (pointer: fine)').matches

/**
 * 소스가 준비된 뒤 콜백을 실행하고, 정리 함수를 돌려준다.
 *
 * isStyleLoaded()로 판단하면 안 된다. 이 값은 "모든 소스의 타일까지 다 왔는가"를
 * 보기 때문에 지도가 조금이라도 움직이는 중이면 false가 된다. 그때 once('load')로
 * 미루면 'load'는 이미 지나가 다시 오지 않으므로 콜백이 영영 실행되지 않는다.
 * 새로 등록한 플레어가 지도에 올라오지 않아 클릭조차 되지 않던 원인이다.
 *
 * setData는 소스만 있으면 안전하므로 소스 존재 여부만 본다. 소스는 map 'load'
 * 안에서 추가되니, 아직 없다면 load가 아직 오지 않은 것이라 기다려도 안전하다.
 */
function whenSourceReady(map: MapLibreMap, sourceId: string, run: () => void): () => void {
  // GPU 연결을 잃은 지도는 스타일이 없고(rotate 참고) 다시 load되지도 않는다.
  if (!map.style) return () => {}
  if (map.getSource(sourceId)) {
    run()
    return () => {}
  }
  const handler = () => {
    if (!map.getSource(sourceId)) return
    map.off('load', handler)
    run()
  }
  map.on('load', handler)
  return () => map.off('load', handler)
}

/** 중심에서 반지름 radiusKm인 원을 다각형으로. 내 위치 오차 원과 같은 이유(픽셀이 아니라 실제 거리)로 다각형을 쓴다. */
function circlePolygon(lat: number, lng: number, radiusKm: number, steps = 64): PlaceGeometry {
  const angularDeg = (radiusKm / 6371) * (180 / Math.PI)
  const ring: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const p = destinationPoint(lat, lng, (i * 360) / steps, angularDeg)
    ring.push([p.lng, p.lat])
  }
  return { type: 'Polygon', coordinates: [ring] }
}

/** 검색한 곳을 그릴 도형. 지역인데 경계가 없으면(너무 커서 서버가 뺐다) 아무것도 그리지 않고 화면만 맞춘다. */
function toPlaceGeoJson(place: PlaceResult | null) {
  const features: { type: 'Feature'; properties: Record<string, never>; geometry: PlaceGeometry }[] = []
  if (place?.kind === 'AREA' && place.geometry) {
    features.push({ type: 'Feature', properties: {}, geometry: place.geometry })
  } else if (place?.kind === 'PLACE') {
    features.push({
      type: 'Feature',
      properties: {},
      // 백엔드가 아직 옛 응답(지름 필드)을 주는 배포 사이에는 반지름이 없다. 그때도 원이 사라지지 않게 50m로 그린다.
      geometry: circlePolygon(place.latitude, place.longitude, (place.circleRadiusM ?? 50) / 1000),
    })
  }
  return { type: 'FeatureCollection' as const, features }
}

/**
 * 내 위치 점과 오차 원을 하나의 FeatureCollection으로 만든다.
 *
 * 오차 원을 폴리곤으로 그리는 이유는 circle-radius가 픽셀 단위라 줌을 바꾸면 실제
 * 반경과 어긋나기 때문이다. 오차 100m는 어느 줌에서든 100m로 보여야 의미가 있다.
 */
function toMyLocationGeoJson(point: LocatedPoint | null) {
  if (!point) return { type: 'FeatureCollection' as const, features: [] }

  const dot = {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [point.longitude, point.latitude] },
    properties: { kind: 'dot' },
  }

  // 오차 반경을 모르면(IP 기반) 원을 그리지 않는다. 임의의 반경을 그리면 실제로는
  // 측정하지 않은 정확도를 화면이 주장하게 된다.
  if (point.accuracyMeters == null || point.accuracyMeters <= 0) {
    return { type: 'FeatureCollection' as const, features: [dot] }
  }

  const accuracy = {
    type: 'Feature' as const,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [accuracyRing(point, point.accuracyMeters)],
    },
    properties: { kind: 'accuracy' },
  }

  // 오차 원을 먼저 넣어 점이 그 위에 오게 한다.
  return { type: 'FeatureCollection' as const, features: [accuracy, dot] }
}

/** 중심에서 반경 radiusMeters 떨어진 대권 위의 점들로 원을 근사한다. */
function accuracyRing(center: GeoPoint, radiusMeters: number, steps = 64): [number, number][] {
  const EARTH_RADIUS_KM = 6371
  const angularDeg = ((radiusMeters / 1000 / EARTH_RADIUS_KM) * 180) / Math.PI
  const ring: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const p = destinationPoint(center.latitude, center.longitude, (i / steps) * 360, angularDeg)
    ring.push([p.lng, p.lat])
  }
  return ring
}

function toFlareGeoJson(flares: Flare[]) {
  return {
    type: 'FeatureCollection' as const,
    features: flares.map((flare) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [flare.longitude, flare.latitude] },
      properties: {
        id: flare.id,
        // 사용자 플레어는 분류 색, 공공 정보·공식 안내·화산은 무지개 밖의 색, 위치만 아는 플레어는 회색(flareColor).
        color: flareColor(flare),
        // 답을 기다리는 질문은 빛나는 플레어 레이어가 아니라 불씨 레이어가 그린다.
        question: isOpenQuestion(flare),
        // 목격자가 많을수록 밝고 크게. 신뢰도를 라스 위에서 바로 읽을 수 있게 한다.
        // 상한을 두는 이유는 공감이 많은 플레어 하나가 화면을 뒤덮지 않게 하기 위함이다.
        confirmBoost: flare.restricted ? 0 : Math.min(flare.confirmCount, CONFIRM_BOOST_MAX),
        // 플레어마다 반짝이는 박자를 다르게 한다. 같으면 화면의 플레어가 한꺼번에 깜빡여 신호등처럼 보인다.
        // id에서 정해지므로 새로고침해도 같은 플레어는 같은 박자다.
        phase: (flare.id * 2.399963) % (Math.PI * 2),
        speed: 1.1 + ((flare.id * 0.618034) % 1) * 1.4,
      },
    })),
  }
}

function toDraftGeoJson(drafts: DraftFlare[]) {
  return {
    type: 'FeatureCollection' as const,
    features: drafts.map((draft) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [draft.longitude, draft.latitude] },
      properties: { id: draft.id },
    })),
  }
}

/**
 * 플레어 한 벌(빛무리 → 본체 → 반짝이는 긴 광선)을 얹는다. 등록된 플레어와 임시 플레어가 생김새를 공유하고 색과 밝기만 다르다.
 *
 * @param color          색. 등록된 플레어는 분류마다 달라 ['get', 'color'], 임시 플레어는 고정 색 문자열
 * @param boostByConfirm 공감 수만큼 크기를 키울지. 등록된 플레어에만 적용하고 임시 플레어에는
 *                       쓰지 않는다 — 임시 플레어는 아직 아무도 확인하지 않은 상태이므로.
 */
function addFlareLayers(
  map: MapLibreMap,
  sourceId: string,
  prefix: string,
  color: string | unknown[],
  opacityScale: number,
  boostByConfirm = false,
  filter?: unknown,
) {
  const withFilter = filter ? { filter: filter as never } : {}
  /**
   * 줌에 따라 커지는 크기에, 공감 수에 비례한 크기를 더한다. 공감이 없으면 기존 크기와 같다.
   *
   * 공감 보너스는 줌 보간의 **각 출력값 안에서** 더한다. 보간식 바깥을 감싸면
   * (`['+', ['interpolate', …, ['zoom'], …], 보너스]`) MapLibre가 "zoom 표현식은 최상위
   * step/interpolate의 입력으로만 쓸 수 있다"며 레이어 추가 자체를 거부한다. 그 결과 등록된 플레어의
   * 오라·헤일로·색 성광 레이어가 통째로 빠지고 흰 코어만 그려졌다. 오류가 콘솔에만 찍히고 화면은
   * 그럭저럭 플레어처럼 보여서 오래 눈에 띄지 않았다.
   */
  const zoomRamp = (
    [zoomLow, sizeLow]: [number, number],
    [zoomHigh, sizeHigh]: [number, number],
    perConfirm: number,
  ): unknown => {
    const withBoost = (size: number): unknown =>
      boostByConfirm ? ['+', size, ['*', ['coalesce', ['get', 'confirmBoost'], 0], perConfirm]] : size
    return ['interpolate', ['linear'], ['zoom'], zoomLow, withBoost(sizeLow), zoomHigh, withBoost(sizeHigh)]
  }
  const image = (prefixId: string): unknown =>
    typeof color === 'string' ? `${prefixId}${color}` : ['concat', prefixId, color]

  // 넓고 옅은 빛무리. 클릭 판정 범위도 겸한다(스프라이트의 투명한 가장자리는 클릭에 잡히지 않는다).
  map.addLayer({
    id: `${prefix}-aura-layer`,
    type: 'circle',
    source: sourceId,
    ...withFilter,
    paint: {
      'circle-radius': zoomRamp([1, 7], [10, 15], 0.9) as never,
      'circle-color': color as string,
      'circle-opacity': 0.22 * opacityScale,
      'circle-blur': 1,
    },
  })

  map.addLayer({
    id: `${prefix}-body`,
    type: 'symbol',
    source: sourceId,
    ...withFilter,
    layout: {
      'icon-image': image(FLARE_BODY_IMAGE_PREFIX) as never,
      'icon-size': zoomRamp([1, 0.42], [10, 0.8], 0.04) as never,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': opacityScale },
  })

  // 긴 광선만 따로 둔다. 투명도는 반짝임 루프가 바꾼다(MapGlobe의 updateTwinkle).
  map.addLayer({
    id: `${prefix}-sparkle`,
    type: 'symbol',
    source: sourceId,
    ...withFilter,
    layout: {
      'icon-image': image(FLARE_SPARKLE_IMAGE_PREFIX) as never,
      'icon-size': zoomRamp([1, 0.5], [10, 0.95], 0.05) as never,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': 0.6 * opacityScale },
  })
}

export default function MapGlobe({
  flares,
  quakes,
  selectedFlareId,
  selectionToken,
  onSelect,
  draftFlares,
  onDraftCreate,
  onDraftSelect,
  onDraftRemove,
  initialFocusLatLng,
  initialView = null,
  resetViewToken = 0,
  myLocation,
  locating,
  locateError,
  onLocateRequest,
  onViewportChange,
  onZoomOutToHome,
  onReady,
  onContextLost,
  onFlashlightZoomChange,
  place = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const haloRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const myLocationRef = useRef<LocatedPoint | null>(null)
  myLocationRef.current = myLocation
  const readyRef = useRef(false)
  const mapRef = useRef<MapLibreMap | null>(null)
  const isInteractingRef = useRef(false)
  const suppressNextMapClickRef = useRef(false)
  /** 열려 있는 지진 정보 창. 열려 있는 동안은 자전을 멈춘다(rotate 참고). */
  const quakePopupRef = useRef<maplibregl.Popup | null>(null)
  /** 검색한 곳. 표시 중에는 자전을 멈춘다 — 나라를 찾았는데 돌아가 버리면 띠가 화면 밖으로 밀린다. */
  const placeRef = useRef<PlaceResult | null>(place)
  placeRef.current = place
  /** 임시 플레어 위에서 우클릭한 경우, 전역 우클릭(=새 플레어 생성)까지 실행되지 않게 막는다. */
  const suppressNextContextMenuRef = useRef(false)
  const appliedInitialFocusRef = useRef(false)
  // 지도는 한 번만 만든다. 그 시점의 값만 쓰므로 ref로 붙잡아 둔다.
  const initialViewRef = useRef(initialView)
  /**
   * 첫 화면(라스 전체)의 중심. 지도를 만드는 시점에는 네트워크 조회 결과를 기다릴 수
   * 없으므로 표준시로 추정한 경도를 먼저 쓰고, IP/GPS 위치가 도착하면 실제 값으로 교체한다.
   * 로고를 눌러 돌아올 때도 이 값을 쓰므로 항상 접속자의 대륙이 보인다.
   */
  const homeCenterRef = useRef<[number, number]>([approximateLongitudeFromTimezone(), 20])

  // 최신 콜백/props를 ref로 보관 — map 인스턴스 이벤트 리스너는 마운트 시 1회만 등록되므로
  // 클로저 안에서 항상 최신 값을 읽기 위함.
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onDraftCreateRef = useRef(onDraftCreate)
  onDraftCreateRef.current = onDraftCreate
  const onViewportChangeRef = useRef(onViewportChange)
  onViewportChangeRef.current = onViewportChange
  const onZoomOutToHomeRef = useRef(onZoomOutToHome)
  onZoomOutToHomeRef.current = onZoomOutToHome
  const onContextLostRef = useRef(onContextLost)
  onContextLostRef.current = onContextLost
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onFlashlightZoomChangeRef = useRef(onFlashlightZoomChange)
  onFlashlightZoomChangeRef.current = onFlashlightZoomChange
  const onDraftSelectRef = useRef(onDraftSelect)
  onDraftSelectRef.current = onDraftSelect
  const onDraftRemoveRef = useRef(onDraftRemove)
  onDraftRemoveRef.current = onDraftRemove
  const flaresRef = useRef(flares)
  flaresRef.current = flares
  const quakesRef = useRef(quakes)
  quakesRef.current = quakes
  const subwayLines = useSettingsStore((s) => s.subwayLines)
  const subwayLinesRef = useRef(subwayLines)
  subwayLinesRef.current = subwayLines
  const draftFlaresRef = useRef(draftFlares)
  draftFlaresRef.current = draftFlares
  /** 임시 플레어가 있을 때만 명멸 애니메이션을 돌리기 위한 플래그. */
  const hasDraftsRef = useRef(draftFlares.length > 0)
  hasDraftsRef.current = draftFlares.length > 0

  useEffect(() => {
    if (!containerRef.current) return

    const startView = initialViewRef.current
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: createEarthMapStyle(detectLabelLanguage()),
      center: startView ? [startView.center.longitude, startView.center.latitude] : homeCenterRef.current,
      zoom: INITIAL_ZOOM,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      doubleClickZoom: false,
      // pitch/bearing 조작을 막아 카메라가 항상 라스를 수직으로 내려다보게 고정한다.
      // 대기광(halo)이 화면 중심 대칭 원이라는 전제로 계산되므로, 기울어지면 어긋난다.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      // ⓘ 버튼 하나로 접히는 형태. 라스 화면을 해치지 않으면서 출처 표기 의무를
      // 충족한다 — 특히 OpenStreetMap 파생 데이터는 ODbL상 표기가 의무다.
      // 기본 자리(오른쪽 아래)는 옵션·내 위치 단추 자리라, 기본 컨트롤을 끄고 아래에서 왼쪽 아래에 직접 붙인다.
      attributionControl: false,
      // 줌을 오갈 때 상위 줌 타일이 캐시에서 밀려나면 그 영역이 다시 빈 채로 그려진다.
      // 캐시를 넉넉히 잡아 되돌아왔을 때 재요청 없이 즉시 표시되게 한다.
      maxTileCacheSize: 500,
    })
    mapRef.current = map
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        // 구름은 타일 소스가 아니라 커스텀 레이어(mapDaylightLayer)라 표기를 직접 단다. EUMETSAT 표기는 CC BY 4.0
        // 조건이다(docs/data-sources.md).
        customAttribution: `Clouds: NASA GIBS · EUMETSAT · NOAA GMGSI, contains modified EUMETSAT Meteosat data ${new Date().getFullYear()}`,
      }),
      'bottom-left',
    )
    // 라스 투영(globe)은 스타일에 들어 있어서, 스타일이 적용되기 전에는 평면 지도로 잰 크기가 나온다.
    // 스타일이 준비된 첫 프레임에 맞춘다. 화면은 reveal 전이라 이 보정이 보이지 않는다.
    if (startView) {
      const matchOnStyle = () => {
        if (!map.isStyleLoaded()) return
        map.off('render', matchOnStyle)
        matchGlobeRadius(map, startView.globeRadiusPx)
      }
      map.on('render', matchOnStyle)
    }

    // 로딩 중에는 부분적으로만 채워진 타일과 대기광이 그대로 노출된다. 스타일과 타일이
    // 모두 준비된 뒤 한 번에 페이드인시킨다. 자동 자전이 매 프레임 setCenter를 호출해
    // 'idle'이 발생하지 않으므로, 매 프레임 발생하는 'render'에서 직접 확인한다.
    let revealTimeoutId: number | undefined
    let attribCollapseId: number | undefined
    function reveal() {
      if (readyRef.current) return
      readyRef.current = true
      map.off('render', tryReveal)
      window.clearTimeout(revealTimeoutId)
      // compact 모드라도 MapLibre는 처음엔 펼친 상태(maplibregl-compact-show)로 시작한다. 라스를 가리므로
      // 5초 뒤 접는다(끌면 MapLibre가 스스로 접는다). 바로 접지 않는 이유: OpenStreetMap 표기 지침은 닫기 동작,
      // 지도 조작, 5초 경과 중 하나가 있을 때만 접기를 허용한다. 접은 뒤에는 ⓘ로 다시 본다.
      attribCollapseId = window.setTimeout(() => {
        map
          .getContainer()
          .querySelector('.maplibregl-ctrl-attrib')
          ?.classList.remove('maplibregl-compact-show')
      }, 5000)
      rootRef.current?.classList.add('map-globe--ready')
      onReadyRef.current?.()
    }
    function tryReveal() {
      if (map.isStyleLoaded() && map.areTilesLoaded()) reveal()
    }
    map.on('render', tryReveal)

    // 래스터 레이어가 부분적으로만 로딩된 채 그려지면, 도착한 타일 영역만 다르게 보여
    // 사각형 경계가 드러난다. 소스가 준비되기 전에는 불투명도를 0으로 눌러 아래
    // 레이어(NASA)만 보이게 하고, 준비되면 원래 램프를 되돌린다. 전환 400ms는
    // 스타일에 정의돼 있어 화면 전체가 한 번에 자연스럽게 바뀐다.
    const syncRasterGates = () => {
      if (!map.style) return
      if (map.getLayer('satellite-base')) {
        const gated =
          map.getZoom() < ESRI_GATE_MAX_ZOOM && !map.isSourceLoaded('esri-satellite')
        map.setPaintProperty('satellite-base', 'raster-opacity', gated ? 0 : ESRI_OPACITY)
      }
      if (map.getLayer('dark-base')) {
        const gated =
          map.getZoom() < DARK_GATE_MAX_ZOOM && !map.isSourceLoaded('esri-dark-gray')
        map.setPaintProperty('dark-base', 'raster-opacity', gated ? 0 : DARK_BASE_OPACITY)
      }
    }
    map.on('sourcedata', syncRasterGates)
    map.on('moveend', syncRasterGates)
    map.on('zoom', syncRasterGates)
    // 타일 하나가 끝내 도착하지 않아도 화면이 영원히 비어 있지 않도록 하는 안전장치.
    revealTimeoutId = window.setTimeout(reveal, 5000)
    let nearbyCountryIntervalId: number | undefined

    let viewportTimeoutId: number | undefined
    const scheduleViewportQuery = () => {
      window.clearTimeout(viewportTimeoutId)
      if (map.getZoom() < VIEWPORT_QUERY_MIN_ZOOM) return
      viewportTimeoutId = window.setTimeout(() => {
        const bounds = map.getBounds()
        onViewportChangeRef.current?.({
          southLat: bounds.getSouth(),
          northLat: bounds.getNorth(),
          westLng: bounds.getWest(),
          eastLng: bounds.getEast(),
        })
      }, VIEWPORT_QUERY_DEBOUNCE_MS)
    }
    map.on('moveend', scheduleViewportQuery)

    // 축소하다 지구가 홈 라스가 지도로 넘어가던 크기까지 작아지면 그 자리에서 홈 라스로 돌아간다.
    // 들어갈 때와 같은 크기·같은 중심을 넘겨, 오가는 순간 지구 크기와 위치가 튀지 않게 한다.
    // 사용자가 축소하는 중일 때만 본다 — 로고 버튼처럼 코드가 줌을 바꿀 때까지 돌아가면 안 된다.
    // MapLibre는 최소 줌에서 더 축소하려는 입력을 조용히 무시하고 이벤트도 내지 않으므로, 최소 줌에 닿은
    // 경우(화면이 아주 납작해 기준 크기보다 최소 줌이 큰 때)도 원본 입력(휠, 두 손가락 핀치)에서 직접 확인한다.
    // 마지막 휠·핀치 입력 시각. 자동 자전이 이 직후에는 쉬게 하는 데 쓴다(아래 rotate).
    let lastZoomInputAt = 0
    let lastZoomOutInputAt = -Infinity
    let exited = false
    let pinchDistance: number | null = null
    const atMinZoom = () => map.getZoom() <= MIN_ZOOM + 0.01
    const exitIfSmallEnough = () => {
      if (exited || performance.now() - lastZoomOutInputAt > ZOOM_OUT_INPUT_WINDOW_MS) return
      const container = map.getContainer()
      const exitRadius = homeGlobeRadiusPx(container.clientWidth, container.clientHeight, HOME_GLOBE_EXIT_ZOOM)
      const radius = globeRadiusOnScreen(map)
      if (radius > exitRadius && !atMinZoom()) return
      exited = true
      const center = map.getCenter()
      onZoomOutToHomeRef.current?.({ center: { latitude: center.lat, longitude: center.lng }, globeRadiusPx: radius })
    }
    map.on('zoom', exitIfSmallEnough)
    // GPU 메모리가 모자라면 브라우저가 WebGL 컨텍스트를 끊는다. 그러면 화면이 마지막 그림 그대로 굳고 조작도 먹지 않는다.
    // 휴대폰에서 라스와 지도를 빠르게 오가다 화면이 굳는 일이 있었다(2026-11-14). 위치 계산은 GPU 없이 되므로 지금 화면을 넘긴다.
    const onWebglContextLost = () => {
      if (exited) return
      exited = true
      trackError('webgl.context_lost', undefined, {
        view: 'map',
        zoom: map.getZoom().toFixed(2),
        texture: lastNightTextureSize,
      })
      const center = map.getCenter()
      onContextLostRef.current?.({ center: { latitude: center.lat, longitude: center.lng }, globeRadiusPx: globeRadiusOnScreen(map) })
    }
    map.on('webglcontextlost', onWebglContextLost)
    const onWheel = (e: WheelEvent) => {
      lastZoomInputAt = performance.now()
      if (e.deltaY > 0) {
        lastZoomOutInputAt = lastZoomInputAt
        exitIfSmallEnough()
      }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        pinchDistance = null
        return
      }
      lastZoomInputAt = performance.now()
      const [a, b] = [e.touches[0], e.touches[1]]
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      if (pinchDistance !== null && distance < pinchDistance) {
        lastZoomOutInputAt = lastZoomInputAt
        exitIfSmallEnough()
      }
      pinchDistance = distance
    }
    const onTouchEnd = () => {
      pinchDistance = null
    }
    const canvasContainer = map.getCanvasContainer()
    canvasContainer.addEventListener('wheel', onWheel, { passive: true })
    canvasContainer.addEventListener('touchmove', onTouchMove, { passive: true })
    canvasContainer.addEventListener('touchend', onTouchEnd)

    const setInteractingTrue = () => {
      isInteractingRef.current = true
    }
    const setInteractingFalse = () => {
      isInteractingRef.current = false
    }
    map.on('mousedown', setInteractingTrue)
    map.on('mouseup', setInteractingFalse)
    map.on('dragstart', setInteractingTrue)
    map.on('dragend', setInteractingFalse)
    map.on('zoomstart', setInteractingTrue)
    map.on('zoomend', setInteractingFalse)

    // 실제 낮·밤과 실시간 구름. 국경선·지명·플레어보다 아래에 깔아 그것들은 밤에도 그대로 보이게 한다.
    // 'load'는 타일까지 다 받은 뒤라 지도가 이미 보인 다음이다. 그때 붙이면 대낮 지구가 먼저 보였다가 바뀌므로
    // 스타일이 준비되는 즉시 붙인다.
    const daylightLayer = createDaylightLayer(DAYLIGHT_LAYER_ID)
    map.once('style.load', () => map.addLayer(daylightLayer, 'country-boundaries'))

    // 손전등(우클릭, 휴대폰은 길게 누르기). 밤이 어둡게 덮이는 배율(MAP_DAYLIGHT_NONE_ZOOM 미만)에서만 켠다. 그보다
    // 확대하면 밤 효과가 없어 비출 것이 없고, 우클릭은 플레어 찍기로 쓴다. 해가 진 곳만 비추고, 누른 채 움직이면
    // 따라가며(낮으로 넘어가면 꺼짐), 떼면 서서히 꺼진다.
    let flashing = false
    const aimFlashlight = ({ lng, lat }: { lng: number; lat: number }) => {
      const night = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && isNight(lng, lat)
      daylightLayer.setFlashlight(night ? { lng, lat } : null)
    }
    const flashlightZoom = () => map.getZoom() < MAP_DAYLIGHT_NONE_ZOOM
    map.on('mousedown', (e: MapMouseEvent) => {
      if (e.originalEvent.button !== 2 || !flashlightZoom()) return
      flashing = true
      map.getCanvas().style.cursor = MOON_CURSOR
      aimFlashlight(e.lngLat)
    })
    map.on('mousemove', (e: MapMouseEvent) => {
      if (flashing) aimFlashlight(e.lngLat)
    })
    // 지도 밖에서 버튼을 떼도 꺼지도록 window에서 받는다.
    const stopFlashlight = (e: MouseEvent) => {
      if (e.button !== 2 || !flashing) return
      flashing = false
      map.getCanvas().style.cursor = ''
      daylightLayer.setFlashlight(null)
    }
    window.addEventListener('mouseup', stopFlashlight)

    // 휴대폰: 손가락 하나로 움직이지 않고 오래 누르면 켠다. 켜진 동안은 지도가 끌려가지 않게 끌기를 잠시 끈다.
    let longPressId = 0
    let touchStart: { x: number; y: number } | null = null
    let touchPoint = { x: 0, y: 0 }
    let touchFlashing = false
    // 손가락보다 위를 비춘다(FLASHLIGHT_TOUCH_OFFSET_PX).
    const aimAboveFinger = ({ x, y }: { x: number; y: number }) =>
      aimFlashlight(map.unproject([x, y - FLASHLIGHT_TOUCH_OFFSET_PX]))
    map.on('touchstart', (e: MapTouchEvent) => {
      window.clearTimeout(longPressId)
      touchStart = e.points.length === 1 && flashlightZoom() ? { x: e.point.x, y: e.point.y } : null
      if (!touchStart) return
      touchPoint = e.point
      longPressId = window.setTimeout(() => {
        touchFlashing = true
        map.dragPan.disable()
        aimAboveFinger(touchPoint)
      }, HOME_GLOBE_LONG_PRESS_MS)
    })
    map.on('touchmove', (e: MapTouchEvent) => {
      if (touchFlashing) {
        aimAboveFinger(e.point)
        return
      }
      if (!touchStart) return
      touchPoint = e.point
      const moved = Math.hypot(e.point.x - touchStart.x, e.point.y - touchStart.y)
      if (e.points.length !== 1 || moved > HOME_GLOBE_LONG_PRESS_TOLERANCE_PX) {
        touchStart = null
        window.clearTimeout(longPressId)
      }
    })
    const endTouchFlashlight = () => {
      window.clearTimeout(longPressId)
      touchStart = null
      if (!touchFlashing) return
      touchFlashing = false
      map.dragPan.enable()
      daylightLayer.setFlashlight(null)
    }
    map.on('touchend', endTouchFlashlight)
    map.on('touchcancel', endTouchFlashlight)

    let flashlightAvailable = flashlightZoom()
    onFlashlightZoomChangeRef.current?.(flashlightAvailable)
    map.on('zoom', () => {
      if (flashlightZoom() === flashlightAvailable) return
      flashlightAvailable = !flashlightAvailable
      onFlashlightZoomChangeRef.current?.(flashlightAvailable)
    })

    map.on('load', () => {
      if (!map.hasImage(QUESTION_IMAGE)) {
        map.addImage(QUESTION_IMAGE, createSparkImage(QUESTION_EMBER_DIM_COLOR), {
          pixelRatio: FLARE_SPRITE_PIXEL_RATIO,
        })
        map.addImage(QUESTION_HOT_IMAGE, createSparkImage(QUESTION_FLARE_COLOR), {
          pixelRatio: FLARE_SPRITE_PIXEL_RATIO,
        })
      }
      for (const flareColor of FLARE_COLORS) {
        if (!map.hasImage(FLARE_BODY_IMAGE_PREFIX + flareColor)) {
          map.addImage(FLARE_BODY_IMAGE_PREFIX + flareColor, createFlareBodyImage(flareColor), {
            pixelRatio: FLARE_SPRITE_PIXEL_RATIO,
          })
          map.addImage(FLARE_SPARKLE_IMAGE_PREFIX + flareColor, createFlareSparkleImage(flareColor), {
            pixelRatio: FLARE_SPRITE_PIXEL_RATIO,
          })
        }
      }

      addSubwayLayer(map, 'country-boundaries', subwayLinesRef.current, detectLabelLanguage())
      ensureSubwayData(map, subwayLinesRef.current)
      map.on('zoomend', () => ensureSubwayData(map, subwayLinesRef.current))

      // 지진: 지도 스타일 레이어 전체 위, 플레어 아래. 플레어보다 먼저 얹어 같은 자리에 겹치면 플레어가 눌린다.
      // 'country-boundaries' 앞에 넣으면 라스 배율에서 낮·밤 레이어(커스텀 레이어)에 덮여 보이지 않았다(2026-11-17 헤드리스).
      addQuakeLayers(map, quakesRef.current, KMA_ATTRIBUTION)
      map.on('click', QUAKE_HIT_LAYER_ID, (e: MapLayerMouseEvent) => {
        // 플레어가 함께 눌렸으면 플레어 쪽이 처리한다.
        if (map.queryRenderedFeatures(e.point, { layers: [...FLARE_CLICK_LAYER_IDS] }).length > 0) return
        suppressNextMapClickRef.current = true
        const id = e.features?.[0]?.properties?.id
        const quake = quakesRef.current.find((q) => q.id === id)
        if (!quake) return
        // 정보 창은 진앙 좌표에 붙어 있어, 자전이 진앙을 화면 가장자리로 밀면 창이 잘렸다(2026-11-17 휴대폰).
        // 진앙을 화면 가운데로 옮기고 창이 열린 동안 자전을 멈춘다. 창 자리는 MapLibre가 화면 안에 들어가는 쪽(위·아래·옆)으로 정한다.
        quakePopupRef.current?.remove()
        // 진앙 점(반지름 최대 6px)과 빛무리(그 2.6배)를 덮지 않게 점에서 충분히 띄운다.
        const popup = new maplibregl.Popup({ className: 'quake-popup', maxWidth: '280px', offset: 24 })
          .setLngLat([quake.longitude, quake.latitude])
          .setDOMContent(quakePopupContent(quake))
          .addTo(map)
        quakePopupRef.current = popup
        popup.on('close', () => {
          if (quakePopupRef.current === popup) quakePopupRef.current = null
        })
        // 진앙 주변 지형이 보이는 배율로 맞춘다. 더 당겨 있었으면 물러나고, 라스 전체였으면 그만큼 다가간다.
        map.flyTo({ center: [quake.longitude, quake.latitude], zoom: NATURAL_EVENT_FOCUS_ZOOM, speed: 1.2, curve: 1.4, essential: true })
      })
      map.on('mouseenter', QUAKE_HIT_LAYER_ID, () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', QUAKE_HIT_LAYER_ID, () => {
        map.getCanvas().style.cursor = ''
      })

      // 검색한 곳(D-34). 플레어보다 먼저 얹어 그 아래에 깐다. 띠가 플레어를 가리면 정작 볼 것이 안 보인다.
      map.addSource(PLACE_SOURCE_ID, {
        type: 'geojson',
        data: toPlaceGeoJson(placeRef.current),
        attribution: '검색: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap 기여자</a>',
      })
      map.addLayer({
        id: PLACE_FILL_LAYER_ID,
        type: 'fill',
        source: PLACE_SOURCE_ID,
        paint: { 'fill-color': PLACE_GLOW_COLOR, 'fill-opacity': 0.07 },
      })
      map.addLayer({
        id: PLACE_GLOW_LAYER_ID,
        type: 'line',
        source: PLACE_SOURCE_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': PLACE_GLOW_COLOR, 'line-width': 7, 'line-blur': 4, 'line-opacity': 0.55 },
      })
      map.addLayer({
        id: PLACE_LINE_LAYER_ID,
        type: 'line',
        source: PLACE_SOURCE_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': PLACE_LINE_COLOR, 'line-width': 1.8, 'line-opacity': 0.95 },
      })

      map.addSource(FLARES_SOURCE_ID, {
        type: 'geojson',
        data: toFlareGeoJson(flaresRef.current),
        // 외부 데이터 플레어 중 출처 표기를 요구하는 것. 파리 행사는 ODbL(OSM과 같은 조건), 화산 보고는 Smithsonian 이용 조건.
        attribution: PARIS_EVENTS_ATTRIBUTION,
      })
      addFlareLayers(map, FLARES_SOURCE_ID, 'flares', ['get', 'color'], 1, true, ['!', ['get', 'question']])
      map.addLayer({
        id: QUESTION_LAYER_ID,
        type: 'symbol',
        source: FLARES_SOURCE_ID,
        filter: ['==', ['get', 'question'], true],
        layout: {
          'icon-image': QUESTION_IMAGE,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.36, 10, 0.62],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      })
      map.addLayer({
        id: QUESTION_HOT_LAYER_ID,
        type: 'symbol',
        source: FLARES_SOURCE_ID,
        filter: ['==', ['get', 'question'], true],
        layout: {
          'icon-image': QUESTION_HOT_IMAGE,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.36, 10, 0.62],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      })

      // 임시 플레어는 나중에 얹어 등록된 플레어 위에 오게 한다 — 같은 자리에 겹쳤을 때
      // 아직 처리해야 할 임시 플레어가 클릭에 먼저 잡히도록.
      map.addSource(DRAFTS_SOURCE_ID, {
        type: 'geojson',
        data: toDraftGeoJson(draftFlaresRef.current),
      })
      addFlareLayers(map, DRAFTS_SOURCE_ID, 'drafts', DRAFT_FLARE_COLOR, 0.85)

      // 내 위치. 플레어와 달리 클릭 대상이 아니므로 판정 레이어를 두지 않는다.
      map.addSource(MY_LOCATION_SOURCE_ID, {
        type: 'geojson',
        data: toMyLocationGeoJson(myLocationRef.current),
      })

      // 세 레이어 모두 minzoom 아래에서는 그려지지 않는다. 어떻게 확대했는지("내 위치"
      // 버튼이든 마우스 휠이든)와 무관하게 줌만으로 결정되므로 별도 상태가 필요 없다.
      map.addLayer({
        id: 'my-location-accuracy',
        type: 'fill',
        source: MY_LOCATION_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'accuracy'],
        minzoom: MY_LOCATION_MIN_ZOOM,
        paint: {
          'fill-color': MY_LOCATION_COLOR,
          'fill-opacity': 0.12,
        },
      })

      map.addLayer({
        id: 'my-location-accuracy-edge',
        type: 'line',
        source: MY_LOCATION_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'accuracy'],
        minzoom: MY_LOCATION_MIN_ZOOM,
        paint: {
          'line-color': MY_LOCATION_COLOR,
          'line-opacity': 0.35,
          'line-width': 1,
        },
      })

      map.addLayer({
        id: 'my-location-dot',
        type: 'circle',
        source: MY_LOCATION_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'dot'],
        minzoom: MY_LOCATION_MIN_ZOOM,
        paint: {
          'circle-radius': 6,
          'circle-color': MY_LOCATION_COLOR,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-opacity': 0.9,
        },
      })

      FLARE_CLICK_LAYER_IDS.forEach((layerId) => {
        map.on('click', layerId, (e: MapLayerMouseEvent) => {
          suppressNextMapClickRef.current = true
          // MapLibre는 GeoJSON 소스도 내부적으로 벡터 타일로 변환하므로 properties 값의
          // 원래 타입이 그대로 유지된다는 보장이 없다. 숫자로 변환해 받는다.
          const id = Number(e.features?.[0]?.properties?.id)
          if (Number.isFinite(id)) onSelectRef.current(id)
        })
        map.on('mouseenter', layerId, () => {
          map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = ''
        })
      })

      // 미리보기: 마우스 아래의 플레어를 한 번에 찾는다. 빛무리·본체·불씨 레이어가 겹쳐 있어 레이어마다 mouseenter를 받으면
      // 같은 플레어에 여러 번 열고 닫는다. 같은 플레어 위에서 움직이는 동안은 다시 만들지 않는다.
      if (CAN_HOVER) {
        const preview = new maplibregl.Popup({
          className: 'flare-preview',
          closeButton: false,
          closeOnClick: false,
          maxWidth: '240px',
          offset: 18,
        })
        let previewId: number | null = null
        const hidePreview = () => {
          previewId = null
          preview.remove()
        }
        map.on('mousemove', (e: MapMouseEvent) => {
          const hit = map.queryRenderedFeatures(e.point, { layers: [...FLARE_CLICK_LAYER_IDS] })[0]
          const id = Number(hit?.properties?.id)
          if (!Number.isFinite(id)) return hidePreview()
          if (id === previewId) return
          const flare = flaresRef.current.find((f) => f.id === id)
          if (!flare) return hidePreview()
          previewId = id
          preview.setLngLat([flare.longitude, flare.latitude]).setDOMContent(flarePreviewContent(flare)).addTo(map)
        })
        map.on('mouseout', hidePreview)
        // 눌러서 패널이 열리면 미리보기는 할 일을 다했다. 끌어서 지도를 옮기는 동안에도 따라다니지 않게 닫는다.
        map.on('click', hidePreview)
        map.on('dragstart', hidePreview)
      }

      DRAFT_CLICK_LAYER_IDS.forEach((layerId) => {
        map.on('click', layerId, (e: MapLayerMouseEvent) => {
          suppressNextMapClickRef.current = true
          const rawId = e.features?.[0]?.properties?.id
          if (rawId != null) onDraftSelectRef.current(String(rawId))
        })
        // 우클릭으로 찍었으니 우클릭으로 지운다.
        map.on('contextmenu', layerId, (e: MapLayerMouseEvent) => {
          suppressNextContextMenuRef.current = true
          const rawId = e.features?.[0]?.properties?.id
          if (rawId != null) onDraftRemoveRef.current(String(rawId))
        })
        map.on('mouseenter', layerId, () => {
          map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = ''
        })
      })

      // 현재 보고 있는 중심 근처의 국가만 이름표를 남기고 나머지는 숨긴다 — 저줌에서
      // 시야에 들어오는 모든 나라 이름이 한꺼번에 뜨면 시선이 분산되기 때문.
      // 스타일 filter의 `distance` 식은 이 라이브러리 버전에서 filter 컨텍스트를 지원하지
      // 않아 항상 false로 평가되므로, querySourceFeatures로 직접 거리순 필터를 만든다.
      const updateNearbyCountryFilter = () => {
        if (!map.style || !map.getLayer('place-country-labels')) return
        const center = map.getCenter()
        const features = map.querySourceFeatures('openmaptiles', {
          sourceLayer: 'place',
          filter: ['==', ['get', 'class'], 'country'],
        })
        const nearbyNames = new Set<string>()
        for (const feature of features) {
          if (feature.geometry.type !== 'Point') continue
          const [lng, lat] = feature.geometry.coordinates
          const distanceKm = haversineDistanceKm(center.lat, center.lng, lat, lng)
          if (distanceKm <= COUNTRY_LABEL_MAX_DISTANCE_KM) {
            const name = feature.properties?.name
            if (typeof name === 'string') nearbyNames.add(name)
          }
        }
        map.setFilter('place-country-labels', [
          'all',
          ['==', ['get', 'class'], 'country'],
          ['in', ['get', 'name'], ['literal', Array.from(nearbyNames)]],
        ])
      }

      updateNearbyCountryFilter()
      map.on('moveend', updateNearbyCountryFilter)
      nearbyCountryIntervalId = window.setInterval(updateNearbyCountryFilter, 400)
    })

    // 빈 곳을 좌클릭하면 선택 해제. 플레어 레이어를 클릭한 경우에는 위쪽 레이어 핸들러가
    // 먼저 처리하면서 suppress 플래그를 세워두므로 여기서 선택이 풀리지 않는다.
    map.on('click', () => {
      if (suppressNextMapClickRef.current) {
        suppressNextMapClickRef.current = false
        return
      }
      onSelectRef.current(null)
    })

    // 우클릭한 지점에 임시 플레어를 찍는다. 브라우저 기본 컨텍스트 메뉴가 뜨면
    // 플레어가 가려지므로 확실히 막는다.
    map.on('contextmenu', (e: MapMouseEvent) => {
      e.preventDefault()
      e.originalEvent?.preventDefault()
      // 임시 플레어 위에서 우클릭한 경우는 삭제로 처리됐으니 새로 만들지 않는다.
      if (suppressNextContextMenuRef.current) {
        suppressNextContextMenuRef.current = false
        return
      }
      // 이 배율의 우클릭은 손전등이다.
      if (map.getZoom() < MAP_DAYLIGHT_NONE_ZOOM) return
      const { lat, lng } = e.lngLat
      // globe 투영에서 라스 바깥(우주)을 클릭하면 좌표가 유효 범위를 벗어날 수 있다.
      // 그대로 두면 백엔드 검증(-90~90 / -180~180)에서 걸리므로 여기서 걸러낸다.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90) return
      onDraftCreateRef.current(lat, lng, map.getZoom())
    })

    // 라스 가장자리 대기광 — MapLibre의 네이티브 Sky/atmosphere는 pitch가 있는 3D 지형용이라
    // 우리처럼 수직으로 내려다보는 globe 뷰에서는 전혀 렌더링되지 않는다(v5.24 기준 확인됨).
    // 라스의 실제 가장자리(limb)가 보이는 각도는 카메라가 멀수록(저줌) 90°에 가깝고
    // 가까워질수록(고줌) 크게 줄어든다(줌4≈45°, 줌6≈25°) — 원근 투영이라 당연한 현상인데,
    // 처음엔 이 사실을 놓치고 항상 90°로 계산해 고줌에서 대기광이 실제 표면보다 훨씬
    // 커지는 버그가 있었다. 이제 project→unproject 왕복 검증으로 실제 가장자리 각도를
    // 이진탐색해 구하고, 그 지점을 화면에 투영해 정확한 반지름을 얻는다.
    const findLimbAngleDeg = (lat: number, lng: number, bearingDeg: number): number => {
      let lo = 1
      let hi = 89.9
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2
        const dest = destinationPoint(lat, lng, bearingDeg, mid)
        const screen = map.project([dest.lng, dest.lat])
        const roundTrip = map.unproject([screen.x, screen.y])
        let dLng = Math.abs(roundTrip.lng - dest.lng)
        if (dLng > 180) dLng = 360 - dLng
        const isVisible = Math.abs(roundTrip.lat - dest.lat) < 0.05 && dLng < 0.05
        if (isVisible) lo = mid
        else hi = mid
      }
      return lo
    }

    const updateHalo = () => {
      const haloEl = haloRef.current
      if (!haloEl) return
      // 준비 전에는 대기광 원이 아직 구형이 아닌 지도 위에 겹쳐 보인다.
      if (!readyRef.current) {
        haloEl.style.opacity = '0'
        return
      }
      const zoom = map.getZoom()
      const fadeOutZoom = 6
      // pitch/bearing이 0이 아니면(지도가 기울어지면) 화면 중심 대칭 원이라는 계산 전제가
      // 깨지므로 안전하게 숨긴다 — dragRotate 등을 꺼뒀지만 이중 방어 차원.
      if (zoom >= fadeOutZoom || map.getPitch() !== 0 || map.getBearing() !== 0) {
        haloEl.style.opacity = '0'
        return
      }
      const center = map.getCenter()
      const centerScreen = map.project([center.lng, center.lat])
      const limbAngle = findLimbAngleDeg(center.lat, center.lng, 90)
      const limb = destinationPoint(center.lat, center.lng, 90, limbAngle)
      const limbScreen = map.project([limb.lng, limb.lat])
      const radius = Math.hypot(limbScreen.x - centerScreen.x, limbScreen.y - centerScreen.y)
      const opacity = 1 - Math.min(1, Math.max(0, (zoom - (fadeOutZoom - 2)) / 2))

      haloEl.style.width = `${radius * 2}px`
      haloEl.style.height = `${radius * 2}px`
      haloEl.style.left = `${centerScreen.x}px`
      haloEl.style.top = `${centerScreen.y}px`
      haloEl.style.opacity = String(opacity)
    }

    // 임시 플레어는 부드럽게 명멸시켜 "아직 등록되지 않은, 곧 사라질 상태"임을 드러낸다.
    const updateDraftPulse = () => {
      if (!hasDraftsRef.current || !map.getLayer('drafts-body')) return
      const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 400)
      map.setPaintProperty('drafts-body', 'icon-opacity', pulse * 0.85)
      map.setPaintProperty('drafts-sparkle', 'icon-opacity', pulse * 0.5)
    }

    // 등록된 플레어의 긴 광선을 플레어마다 다른 박자(phase, speed)로 반짝인다. 시각만 바꾼 식을 넣으면 MapLibre가 플레어마다
    // 계산하므로 플레어 수만큼 자바스크립트로 돌지 않는다. sin의 양수 쪽만 제곱해 짧게 번쩍이고 대부분은 은은하게 둔다.
    let lastTwinkle = 0
    const updateTwinkle = () => {
      const now = performance.now()
      if (now - lastTwinkle < TWINKLE_INTERVAL_MS || !map.getLayer('flares-sparkle')) return
      lastTwinkle = now
      const t = now / 1000
      const wave = ['sin', ['+', ['*', t, ['coalesce', ['get', 'speed'], 1]], ['coalesce', ['get', 'phase'], 0]]]
      map.setPaintProperty('flares-sparkle', 'icon-opacity', [
        '+', 0.18, ['*', 0.82, ['^', ['max', 0, wave], 2]],
      ] as never)
      map.setPaintProperty('flares-body', 'icon-opacity', ['+', 0.88, ['*', 0.12, wave]] as never)
      // 질문 불씨: 박자가 다른 사인 둘을 겹쳐 숯불처럼 불규칙하게 데워졌다 식는다. 플레어의 짧은 번쩍임과 움직임으로도 갈린다.
      if (map.getLayer(QUESTION_HOT_LAYER_ID)) {
        const phase = ['coalesce', ['get', 'phase'], 0]
        const ember = [
          '+',
          ['*', 0.6, ['sin', ['+', ['*', t, 2.3], phase]]],
          ['*', 0.4, ['sin', ['+', ['*', t, 5.9], ['*', phase, 2]]]],
        ]
        map.setPaintProperty(QUESTION_HOT_LAYER_ID, 'icon-opacity', ['+', 0.5, ['*', 0.5, ember]] as never)
      }
    }

    let rafId: number
    const rotate = () => {
      // GPU 연결을 잃으면 MapLibre가 스타일을 바로 파기한다(map.style = null). 그 뒤 라스로 넘어가는 동안(GLOBE_TRANSITION_MS)
      // 이 루프가 레이어를 조회하다 매 프레임 TypeError를 냈다 — 클라이언트 오류 로그로 처음 드러났다(2026-11-14).
      // 스타일이 없으면 루프를 멈춘다. 어차피 이 지도는 곧 내려간다.
      if (!map.style) return
      // isEasing() 확인이 반드시 필요하다. flyTo는 곡선 궤적이라 초반에 줌이 오히려
      // 낮아지는데, 그때 자전이 setCenter를 호출하면 진행 중이던 이동이 통째로 취소된다.
      // (플레어를 클릭해도 확대되지 않던 원인이 이것이었다. 타이머로 자전을 멈추는 것만으로는
      //  애니메이션이 타이머보다 오래 걸릴 때 막지 못한다.)
      //
      // 휠·핀치 확대 중에도 쉬어야 한다. setCenter가 진행 중인 휠 확대 애니메이션을 끊어, 축소가 1.4~1.6
      // 언저리에서 멈추고 최소 줌에 닿지 못해 첫 화면으로 돌아가지 못했다(2026-10-31, 헤드리스에서 3번 중 3번 재현).
      // 휠 사이 간격에는 isZooming()이 잠깐 false가 되므로 마지막 입력 뒤 잠시 더 기다린다.
      const zoomedRecently = performance.now() - lastZoomInputAt < ZOOM_INPUT_ROTATE_PAUSE_MS
      if (
        !isInteractingRef.current &&
        // 지진 정보 창이 열려 있으면 멈춘다. 돌면 진앙과 창이 화면 밖으로 밀려 잘린다.
        !quakePopupRef.current &&
        !placeRef.current &&
        !map.isEasing() &&
        !map.isZooming() &&
        !zoomedRecently &&
        // 옵션의 '자전'. 스토어를 매 프레임 직접 읽어 구독 없이 바로 따른다.
        useSettingsStore.getState().autoRotate &&
        map.getZoom() < AUTO_ROTATE_MAX_ZOOM
      ) {
        const center = map.getCenter()
        center.lng -= AUTO_ROTATE_DEGREES_PER_FRAME
        map.setCenter(center)
      }
      updateHalo()
      updateDraftPulse()
      updateTwinkle()
      animateQuakes(map)
      rafId = requestAnimationFrame(rotate)
    }
    rafId = requestAnimationFrame(rotate)

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('mouseup', stopFlashlight)
      window.clearTimeout(longPressId)
      map.off('sourcedata', syncRasterGates)
      map.off('moveend', syncRasterGates)
      map.off('zoom', syncRasterGates)
      map.off('moveend', scheduleViewportQuery)
      canvasContainer.removeEventListener('wheel', onWheel)
      canvasContainer.removeEventListener('touchmove', onTouchMove)
      canvasContainer.removeEventListener('touchend', onTouchEnd)
      window.clearTimeout(viewportTimeoutId)
      window.clearTimeout(revealTimeoutId)
      window.clearTimeout(attribCollapseId)
      readyRef.current = false
      appliedInitialFocusRef.current = false
      window.clearInterval(nearbyCountryIntervalId)
      // map.remove()도 컨텍스트를 놓으며 같은 이벤트를 낼 수 있다. 스스로 내려가는 것을 '잃었다'로 알리지 않는다.
      map.off('webglcontextlost', onWebglContextLost)
      map.remove()
      mapRef.current = null
    }
  }, [])

  // 설정에서 지하철 노선을 켜고 끈다. 지도가 아직 load 전이면 addSubwayLayer가 ref 값으로 처음 상태를 정한다.
  useEffect(() => {
    const map = mapRef.current
    if (map) setSubwayVisible(map, subwayLines)
  }, [subwayLines])

  // 내 위치 표시 갱신
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenSourceReady(map, MY_LOCATION_SOURCE_ID, () => {
      const source = map.getSource(MY_LOCATION_SOURCE_ID) as GeoJSONSource | undefined
      source?.setData(toMyLocationGeoJson(myLocation))
    })
  }, [myLocation])

  const goToMyLocation = useCallback(async () => {
    const map = mapRef.current
    if (!map || locating) return

    const point = await onLocateRequest()
    if (!point) return

    // 사용자가 명시적으로 누른 이동이므로 자전이 끼어들지 않게 막는다.
    isInteractingRef.current = true
    map.flyTo({
      center: [point.longitude, point.latitude],
      zoom: point.source === 'gps' ? MY_LOCATION_ZOOM : MY_LOCATION_APPROX_ZOOM,
      duration: 2000,
      curve: 1.4,
      essential: true,
    })
    map.once('moveend', () => {
      isInteractingRef.current = false
    })
  }, [locating, onLocateRequest])

  // 플레어 목록이 바뀔 때마다 지도 위 플레어 데이터 갱신
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenSourceReady(map, FLARES_SOURCE_ID, () => {
      const source = map.getSource(FLARES_SOURCE_ID) as GeoJSONSource | undefined
      source?.setData(toFlareGeoJson(flares))
    })
  }, [flares])

  // 지진 목록 갱신(1분마다 받는다). 경과 시간에 따른 밝기도 이때 새로 반영된다.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenSourceReady(map, QUAKES_SOURCE_ID, () => setQuakeData(map, quakes))
  }, [quakes])

  // 임시 플레어 목록 갱신 (생성 / 등록 완료 / 수명 만료로 바뀐다)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenSourceReady(map, DRAFTS_SOURCE_ID, () => {
      const source = map.getSource(DRAFTS_SOURCE_ID) as GeoJSONSource | undefined
      source?.setData(toDraftGeoJson(draftFlares))
    })
  }, [draftFlares])

  // 검색한 곳을 그리고 화면을 맞춘다(D-34). 지도가 막 뜬 경우(라스 홈에서 검색)에는 소스가 생길 때까지 기다린다.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenSourceReady(map, PLACE_SOURCE_ID, () => {
      ;(map.getSource(PLACE_SOURCE_ID) as GeoJSONSource | undefined)?.setData(toPlaceGeoJson(place))
      if (!place) return
      const [west, south, east, north] = place.bbox
      isInteractingRef.current = true
      if (place.kind === 'PLACE') {
        map.flyTo({ center: [place.longitude, place.latitude], zoom: PLACE_POINT_ZOOM, speed: 1.2, curve: 1.4, essential: true })
      } else if (east - west > 180) {
        // 날짜 변경선을 걸친 나라(러시아·피지)는 bbox가 지구를 거의 한 바퀴 돈다. 맞추지 말고 중심에서 라스 배율로 본다.
        map.flyTo({ center: [place.longitude, place.latitude], zoom: COUNTRY_FOCUS_ZOOM, speed: 1.2, curve: 1.4, essential: true })
      } else {
        map.fitBounds(
          [
            [west, south],
            [east, north],
          ],
          // 위쪽은 검색 상자가 덮으므로 더 띄운다.
          { padding: { top: 120, bottom: 60, left: 40, right: 40 }, maxZoom: PLACE_AREA_MAX_ZOOM, speed: 1.2, curve: 1.4, essential: true },
        )
      }
      map.once('moveend', () => {
        isInteractingRef.current = false
      })
    })
  }, [place])

  // 플레어를 선택하면 해당 좌표로 확대 이동
  useEffect(() => {
    const map = mapRef.current
    if (!map || selectedFlareId == null) return
    const flare = flares.find((e) => e.id === selectedFlareId)
    if (!flare) return

    isInteractingRef.current = true
    map.flyTo({
      center: [flare.longitude, flare.latitude],
      // 화산은 주변 지형이 보여야 의미가 있다(NATURAL_EVENT_FOCUS_ZOOM). 위치만 아는 플레어는 분류를 몰라 기본 배율.
      zoom: !flare.restricted && flare.category === 'VOLCANO' ? NATURAL_EVENT_FOCUS_ZOOM : FLARE_FOCUS_ZOOM,
      // 우측 상세 패널이 덮는 만큼 시야를 왼쪽으로 밀어, 선택한 플레어가 패널에 가려지지 않게 한다.
      padding: { top: 0, bottom: 0, left: 0, right: FLARE_PANEL_WIDTH_PX },
      speed: 1.2,
      curve: 1.4,
      essential: true,
    })
    // 자전 재개는 애니메이션이 실제로 끝나는 시점(moveend)에 맞춘다. 고정 타이머로 풀면
    // 이동이 아직 진행 중일 때 자전이 끼어들어 확대가 중간에 멈춘다.
    // moveend가 끝내 오지 않는 경우(중간 취소 등)에 대비해 넉넉한 타이머도 함께 건다.
    const releaseRotation = () => {
      isInteractingRef.current = false
    }
    map.once('moveend', releaseRotation)
    const timer = window.setTimeout(releaseRotation, 8000)
    return () => {
      map.off('moveend', releaseRotation)
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionToken])

  // 접속 위치(GPS/IP)로 최초 1회만 이동
  useEffect(() => {
    const map = mapRef.current
    if (!map || !initialFocusLatLng || appliedInitialFocusRef.current) return

    const apply = () => {
      // 플래그는 실제로 이동을 실행하는 순간에만 세운다. 진입 시점에 세워버리면
      // apply가 끝내 호출되지 않았을 때 재시도 경로까지 영구히 막힌다.
      if (appliedInitialFocusRef.current) return
      appliedInitialFocusRef.current = true
      map.off('render', tryApply)
      // 실제 접속 위치를 알게 됐으니 '첫 화면'의 기준도 여기로 옮긴다.
      // 위도는 극지방 접속자에게 라스가 극만 크게 보이지 않도록 잘라 쓴다.
      homeCenterRef.current = [
        initialFocusLatLng.longitude,
        Math.max(-HOME_VIEW_MAX_ABS_LATITUDE, Math.min(HOME_VIEW_MAX_ABS_LATITUDE, initialFocusLatLng.latitude)),
      ]
      isInteractingRef.current = true
      map.flyTo({
        center: [initialFocusLatLng.longitude, initialFocusLatLng.latitude],
        zoom: COUNTRY_FOCUS_ZOOM,
        speed: 1.0,
        curve: 1.4,
        essential: true,
      })
      setTimeout(() => {
        isInteractingRef.current = false
      }, 2500)
    }

    function tryApply() {
      if (map!.isStyleLoaded()) apply()
    }

    // 'load'는 딱 한 번만 발생하므로 이미 지나간 뒤 once('load')를 걸면 영영 실행되지
    // 않는다. 게다가 map.loaded()는 타일 로딩 상태까지 보기 때문에 load가 끝난 뒤에도
    // false가 될 수 있어, 그 순간에 걸리면 이동이 통째로 유실된다.
    // 매 프레임 발생하는 'render'에서 스타일 준비 여부를 직접 확인한다.
    if (map.isStyleLoaded()) apply()
    else map.on('render', tryApply)

    return () => {
      map.off('render', tryApply)
    }
  }, [initialFocusLatLng])

  // 로고 클릭 → 첫 화면(라스 전체)으로 복귀
  const appliedResetTokenRef = useRef(resetViewToken)
  useEffect(() => {
    const map = mapRef.current
    // 최초 마운트 시점은 이미 라스 전체 화면이므로 아무것도 하지 않는다.
    if (!map || appliedResetTokenRef.current === resetViewToken) return
    appliedResetTokenRef.current = resetViewToken

    isInteractingRef.current = true
    map.flyTo({
      center: homeCenterRef.current,
      zoom: INITIAL_ZOOM,
      // 플레어를 선택할 때 넣었던 우측 패널 여백이 지도에 그대로 남아 있다.
      // 0으로 되돌리지 않으면 라스가 화면 왼쪽으로 치우친 채 복귀한다.
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      speed: 1.2,
      curve: 1.4,
      essential: true,
    })

    const releaseRotation = () => {
      isInteractingRef.current = false
    }
    map.once('moveend', releaseRotation)
    const timer = window.setTimeout(releaseRotation, 8000)
    return () => {
      map.off('moveend', releaseRotation)
      window.clearTimeout(timer)
    }
  }, [resetViewToken])

  return (
    <div className="map-globe" ref={rootRef}>
      <Starfield />
      <div ref={containerRef} className="map-globe__container" />
      <div ref={haloRef} className="globe-halo" />

      <button
        type="button"
        className="my-location-btn"
        onClick={goToMyLocation}
        disabled={locating}
        aria-label="내 위치로 이동"
        aria-busy={locating}
        title="내 위치로 이동"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" fill="currentColor" />
          <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M12 1.6v3.2M12 19.2v3.2M1.6 12h3.2M19.2 12h3.2"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {myLocation?.source === 'ip' && (
        <div className="my-location-note" role="status">
          GPS를 쓸 수 없어 <strong>대략적인 위치</strong>를 보여줍니다
        </div>
      )}

      {locateError && (
        <div className="my-location-note my-location-note--error" role="alert">
          {locateError}
        </div>
      )}
    </div>
  )
}
