export type FlareCategory = 'FIRE' | 'ACCIDENT' | 'WEATHER' | 'CROWD' | 'LEISURE' | 'EVENT' | 'FESTIVAL' | 'VOLCANO' | 'ETC'
/** HIDDEN은 신고가 쌓여 임시 비공개, REMOVED는 운영자 삭제(D-24). ACTIVE가 아니면 화면에서 걷어낸다. */
export type FlareStatus = 'ACTIVE' | 'CLOSED' | 'EXPIRED' | 'DELETED' | 'HIDDEN' | 'REMOVED'
/** 사실 확인의 종류. 한 사람은 한 플레어에 하나만 남긴다. SEEN만 수명을 늘린다(백엔드 ConfirmationKind, D-20). */
export type ConfirmationKind = 'SEEN' | 'ENDED' | 'DISPUTED'
/**
 * 플레어를 만든 주체(백엔드 FlareOrigin, D-22). USER는 사용자가 직접, PUBLIC은 공공 정보(교통 돌발 등 지금 벌어지는 상황),
 * NOTICE는 공식 안내(스키장 개장 등 운영 주체가 공지한 일정). 축제·행사는 출처가 아니라 분류다(D-36).
 * FESTIVAL은 V19 전 NOTICE의 이름, API는 V15 전의 값이다. 배포가 엇갈린 몇 분 동안만 온다 — 각각 NOTICE·PUBLIC으로 다룬다.
 */
export type FlareOrigin = 'USER' | 'PUBLIC' | 'NOTICE' | 'FESTIVAL' | 'API'

/** 공식 안내 플레어인가. 옛 이름(FESTIVAL)도 같이 본다. */
export function isNoticeOrigin(origin: FlareOrigin): boolean {
  return origin === 'NOTICE' || origin === 'FESTIVAL'
}
/**
 * 처음에 무엇으로 만들어졌나(백엔드 FlareKind, D-28). FLARE는 본 사람이 바로 올린 정보 플레어, QUESTION은 궁금한 사람이 먼저 연
 * 질문 핑이다. 질문은 답변이 "도움이 됐어요"를 받으면 플레어로 바뀌고(promotedAt), 그 뒤에도 QUESTION으로 남는다.
 * 값이 없으면(백엔드가 먼저 배포되기 전의 응답) FLARE로 본다.
 */
export type FlareKind = 'FLARE' | 'QUESTION'

/**
 * 플레어 하나. 서버가 상세를 줄 수 있는지에 따라 두 모양 중 하나로 온다.
 * 비로그인 사용자가 접속 국가 밖의 플레어를 볼 때는 위치와 존재만(RestrictedFlare) 온다.
 * 판정은 서버가 하고, 화면은 restricted로 갈라서 쓴다.
 */
export type Flare = DetailedFlare | RestrictedFlare

export interface RestrictedFlare {
  id: number
  status: FlareStatus
  latitude: number
  longitude: number
  expiresAt: string
  countryCode: string | null
  restricted: true
  /** 위치만 받는 사람도 질문의 불씨를 그릴 수 있게 남긴다. */
  kind?: FlareKind
  promotedAt?: string | null
}

export interface DetailedFlare {
  id: number
  title: string
  content: string | null
  category: FlareCategory
  status: FlareStatus
  latitude: number
  longitude: number
  authorId: number
  authorNickname: string
  createdAt: string
  /** 수정된 적이 없으면 null. */
  updatedAt: string | null
  /** 이 시각이 지나면 플레어는 라스에서 사라진다(기본 30분, 공감이 쌓이면 연장된다). */
  expiresAt: string
  /** "나도 봤어요"를 누른 사람 수. 플레어의 크기·밝기와 수명에 반영된다. */
  confirmCount: number
  /** "끝났어요"를 누른 사람 수. */
  endedCount: number
  /** "사실과 달라요"를 누른 사람 수. */
  disputedCount: number
  /** 지금 로그인한 사용자가 "나도 봤어요"를 눌렀는지(= myConfirmation === 'SEEN'). 비로그인이면 항상 false. */
  confirmedByMe: boolean
  /** 지금 로그인한 사용자가 남긴 사실 확인. 없으면 null. 실시간 전파로 온 값에는 늘 null이라 스토어가 이전 값을 지킨다. */
  myConfirmation: ConfirmationKind | null
  /** 플레어가 속한 국가(ISO 3166-1 alpha-2). 공해 등은 null. */
  countryCode: string | null
  restricted: false
  origin: FlareOrigin
  /** 채팅방을 여는지. 공식 안내 플레어(스키장 개장 등)는 false — 서버도 메시지를 거절한다. */
  chatOpen: boolean
  /** 사실 확인 버튼을 보여 주는지. 공식 안내를 옮긴 플레어(스키장 개장 등)는 false — 서버도 거절한다. */
  confirmationsOpen: boolean
  kind?: FlareKind
  /** 질문이 플레어로 바뀐 시각. kind가 QUESTION인데 null이면 아직 답을 기다리는 질문이다. */
  promotedAt?: string | null
  /** 질문을 플레어로 바꾼 답변의 ID. 본문(content)이 그 답변이다. */
  answerMessageId?: number | null
  /** 질문자가 마지막으로 본 메시지 ID. 이보다 작거나 같은 답변은 "질문자 확인함"이다. 시각은 주지 않는다. */
  askerSeenMessageId?: number | null
  /** 질문자가 "더 궁금해요"를 눌렀는지. */
  askerWantsMore?: boolean
}

/** 아직 답을 기다리는 질문인지. 지도에 빛살 없는 불씨로 그리고, 사실 확인 대신 답변을 받는다. */
export function isOpenQuestion(flare: Flare): boolean {
  return flare.kind === 'QUESTION' && !flare.promotedAt
}

/**
 * 아직 서버에 등록되지 않은 임시 플레어. 우클릭으로 찍은 직후 상태이며,
 * 생성자 본인 화면에만 보인다. 내용을 입력해 등록하지 않으면 일정 시간 뒤 사라진다.
 */
export interface DraftFlare {
  id: string
  latitude: number
  longitude: number
  createdAt: number
}

export interface EarthUser {
  id: number
  nickname: string
  level: number
  exp: number
  /** 닉네임을 다른 이름으로 다시 바꿀 수 있는 시각(ISO). 지금 바꿀 수 있으면 null. */
  nicknameChangeableAt: string | null
}

export interface ChatMessage {
  id: number
  flareId: number
  userId: number
  nickname: string
  content: string
  createdAt: string
  /** 질문 핑 답변의 "도움이 됐어요" 수(D-28). 질문이 아닌 대화에서는 0. */
  helpfulCount?: number
  /** 질문자가 "아니에요"로 접었는지. 줄을 긋고 접어 두되 펼쳐 볼 수 있다. */
  folded?: boolean
  /** 내가 "도움이 됐어요"를 눌렀는지. 실시간 전파로 온 값은 늘 false라 화면이 이전 값을 지킨다. */
  helpfulByMe?: boolean
}

export interface RegionSubscription {
  id: number
  label: string
  latitude: number
  longitude: number
  radiusKm: number
}

export const FLARE_CATEGORY_LABEL: Record<FlareCategory, string> = {
  FIRE: '화재',
  ACCIDENT: '사고',
  WEATHER: '기상',
  CROWD: '군중/혼잡',
  LEISURE: '레저',
  EVENT: '행사',
  FESTIVAL: '축제',
  VOLCANO: '화산',
  ETC: '기타',
}

/**
 * 사용자가 고를 수 있는 분류. 화산은 공식 기관 발표로만 표시하므로 뺀다(서버도 거부한다, D-25).
 * 순서는 이름의 가나다순이고, '기타'만 관례대로 맨 끝에 둔다(어느 것에도 안 맞을 때 마지막에 찾는 항목).
 */
export const USER_FLARE_CATEGORIES = (Object.keys(FLARE_CATEGORY_LABEL) as FlareCategory[])
  .filter((category) => category !== 'VOLCANO')
  .sort((a, b) =>
    a === 'ETC' ? 1 : b === 'ETC' ? -1 : FLARE_CATEGORY_LABEL[a].localeCompare(FLARE_CATEGORY_LABEL[b], 'ko'),
  )

/**
 * 필터에 보이는 분류(D-37). 사용자가 고를 수 없는 화산도 거를 수는 있어야 해 넣는다. 순서는 USER_FLARE_CATEGORIES와 같다.
 */
export const FILTER_CATEGORIES = (Object.keys(FLARE_CATEGORY_LABEL) as FlareCategory[]).sort((a, b) =>
  a === 'ETC' ? 1 : b === 'ETC' ? -1 : FLARE_CATEGORY_LABEL[a].localeCompare(FLARE_CATEGORY_LABEL[b], 'ko'),
)

/** 상세 화면의 생성 주체 표시. 외부 데이터 플레어는 작성자 이름 자리에 출처 이름(예: 서울시 교통정보)이 온다. */
export const FLARE_ORIGIN_LABEL: Record<FlareOrigin, string> = {
  USER: '관측자',
  // 출처 이름은 작성자 자리와 본문에 있다.
  PUBLIC: '공공 정보',
  NOTICE: '공식 안내',
  FESTIVAL: '공식 안내',
  API: '공공 정보',
}

/** 위치만 아는 플레어의 색. 누가 무슨 분류로 만들었는지 모르므로 무지개 밖의 중립 회색을 쓴다. */
export const RESTRICTED_FLARE_COLOR = '#8a94a6'

/**
 * 사용자가 아닌 주체(공공 정보·공식 안내·화산)의 플레어 색. 빨강~보라(무지개, 빛의 파장 순서)는 사용자 플레어에 남겨 둔다 —
 * 앞으로 사용자 플레어는 '나도 봤어요'와 대화 활성도에 따라 그 띠 위에서 색이 옮겨 간다(2026-11-20 결정).
 * 그래서 여기는 파장에 없는 색(흰색·분홍·자홍)만 쓴다. 지진(quakeShader QUAKE_WARM)도 같은 이유로 흰색 계열이다.
 */
export const PUBLIC_FLARE_COLOR = '#f2f6ff'
export const NOTICE_FLARE_COLOR = '#ffa6d9'
export const VOLCANO_FLARE_COLOR = '#e0007a'
/**
 * 답을 기다리는 질문(스파크)의 불씨색(D-32). 밝기·채도를 낮춘 구리색이라 밝고 선명한 분류 색과 갈리고, 승급하면 밝은 플레어로
 * 타오른다. 라스 맵은 이 색과 QUESTION_EMBER_DIM_COLOR 사이를 오가게 그린다.
 */
export const QUESTION_FLARE_COLOR = '#b8613a'
/** 불씨가 식은 쪽 색. 라스 맵의 불씨가 이 색과 QUESTION_FLARE_COLOR 사이를 오간다. */
export const QUESTION_EMBER_DIM_COLOR = '#8f3024'

/** 플레어 하나의 표시 색. 라스 홈과 라스 맵이 같은 규칙을 쓴다. */
export function flareColor(flare: Flare): string {
  if (isOpenQuestion(flare)) return QUESTION_FLARE_COLOR
  if (flare.restricted) return RESTRICTED_FLARE_COLOR
  if (flare.category === 'VOLCANO') return VOLCANO_FLARE_COLOR
  if (isNoticeOrigin(flare.origin)) return NOTICE_FLARE_COLOR
  if (flare.origin === 'PUBLIC' || flare.origin === 'API') return PUBLIC_FLARE_COLOR
  return FLARE_CATEGORY_COLOR[flare.category]
}

/** 화면에 나올 수 있는 플레어 색 전부. 라스 맵이 색마다 스프라이트를 미리 올린다. */
export const ALL_FLARE_COLORS = (): string[] => [
  ...new Set([
    ...Object.values(FLARE_CATEGORY_COLOR),
    RESTRICTED_FLARE_COLOR,
    PUBLIC_FLARE_COLOR,
    NOTICE_FLARE_COLOR,
    VOLCANO_FLARE_COLOR,
    QUESTION_FLARE_COLOR,
  ]),
]

export const FLARE_CATEGORY_COLOR: Record<FlareCategory, string> = {
  FIRE: '#ff5c4d',
  ACCIDENT: '#ffb84d',
  WEATHER: '#4dc9ff',
  CROWD: '#c98bff',
  // 눈·잔디 같은 바깥 놀이를 떠올리는 민트. 기상(하늘색)·기타(노랑)와 겹치지 않게 골랐다.
  LEISURE: '#5ef2b8',
  // 행사·축제(D-36). 다른 분류가 쓰지 않은 색상 자리(파랑 230°, 연두 85°)에 둬 서로·기상(하늘)·레저(민트)와 갈린다.
  EVENT: '#6f8dff',
  FESTIVAL: '#b4f05a',
  // 화산은 사용자가 고를 수 없는 공식 출처 전용 분류라 표시 색은 flareColor의 VOLCANO_FLARE_COLOR가 정한다.
  VOLCANO: '#e0007a',
  ETC: '#ffe14d',
}

/**
 * 공식 관측기관이 발표한 지진(GET /api/globe/quakes). 글은 발표 기관의 원문 그대로이고 우리가 판단을 덧붙이지 않는다.
 * 한반도 인근은 기상청만, 같은 지진이면 기상청이다(D-18, docs/data-sources.md). 플레어와 달리 사람이 남기지 않으므로 채팅·공감이 없다.
 */
export interface Quake {
  id: string
  occurredAt: string
  announcedAt: string
  latitude: number
  longitude: number
  magnitude: number | null
  depthKm: number | null
  intensity: string
  location: string
  remark: string
  /** 발표 기관(출처). "기상청" 또는 해외 공식 기관(예: "USGS"). 한반도 인근은 늘 기상청이다(서버 QuakeSources). */
  source?: string
}

/**
 * 지명·장소 검색 결과(GET /api/geo/search, D-34)와 입력 중 후보(GET /api/geo/suggest, D-35). 백엔드 PlaceResponse와 1:1.
 * AREA는 행정구역·섬처럼 경계를 띠로 그리는 지역, PLACE는 역·건물처럼 중심에 원을 그리는 장소다.
 */
export interface PlaceResult {
  kind: 'AREA' | 'PLACE'
  name: string
  address: string
  latitude: number
  longitude: number
  /** [서, 남, 동, 북] */
  bbox: [number, number, number, number]
  /** AREA일 때만. 너무 큰 경계(나라 등)는 null일 수 있고 그때는 bbox로만 화면을 맞춘다. */
  geometry: PlaceGeometry | null
  /** 장소 원의 반지름(m). */
  circleRadiusM: number
  /** 입력 중 후보 중 지역의 OSM 참조. 고를 때 GET /api/geo/place?ref=로 경계를 받는다(D-35). 그 밖에는 null. */
  osmRef?: string | null
}

/** 검색 결과의 경계. GeoJSON 타입 패키지를 직접 의존하지 않으려고 필요한 두 모양만 적는다. */
export type PlaceGeometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] }
