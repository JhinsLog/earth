import { create } from 'zustand'
import { trackAction } from '../lib/telemetry'
import type { FlareCategory } from '../types'

interface SettingsState {
  /** 홈 라스 밤 지역의 도시 불빛. 플레어와 겹쳐 보여 기본은 끈다. 밤 지역의 도시 위치를 찾을 때 켠다. */
  cityLights: boolean
  setCityLights: (on: boolean) => void
  /** 공공 정보(교통 돌발 등 지금 벌어지는 상황)와 지진을 보일지. 기본은 켠다. 사람이 남긴 플레어만 보고 싶을 때 끈다. */
  publicFlares: boolean
  setPublicFlares: (on: boolean) => void
  /** 공식 안내(스키장 개장·파리 행사 등 운영 주체가 알린 일정) 플레어를 보일지. 기본은 켠다. 며칠씩 떠 있어 지금의 상황만 보고 싶을 때 끈다. */
  noticeFlares: boolean
  setNoticeFlares: (on: boolean) => void
  /** 지도를 도시 단위로 확대했을 때 지하철·전철 노선을 보일지. 기본은 켠다. 플레어보다 아래에 그려져 가리지 않는다. */
  subwayLines: boolean
  setSubwayLines: (on: boolean) => void
  /**
   * 자전. 홈 라스는 실제 자전(하루 한 바퀴), 지도는 저배율에서 천천히 돈다(1시간 한 바퀴). 끄면 보던 자리가 멈춰 있고,
   * 홈 라스의 낮·밤 경계는 실제 시각대로 계속 지표 위를 지나간다(태양 위치는 그대로 현실). 기본은 켠다(현실 지구 우선).
   */
  autoRotate: boolean
  setAutoRotate: (on: boolean) => void
  /**
   * 달빛(0~1, 옵션 창의 막대). 해가 진 지역 전체를 이만큼 달빛으로 밝힌다. 휴대폰에서 길게 눌러 비추면 그 자리가
   * 손가락에 가려서 따로 둔다. 현실 지구 우선 원칙에 따라 저장하지 않고 방문마다 0(실제 밤)에서 시작한다.
   */
  moonlight: number
  setMoonlight: (level: number) => void
  /**
   * 필터: 숨길 사용자 플레어 분류. 지도에 글자·그림을 붙이지 않고 빛만 두는 대신(D-31), 보고 싶은 것만 남기게 한다.
   * 출처와 상관없이 모든 플레어에 쓴다(공공 정보 교통사고도 '사고'). 출처는 위의 두 스위치가 따로 맡는다(D-32). 비어 있으면 모두 보인다.
   */
  hiddenCategories: FlareCategory[]
  setCategoryShown: (category: FlareCategory, shown: boolean) => void
  /** 필터: 답을 기다리는 질문(불씨)을 보일지. 기본은 켠다. */
  questionFlares: boolean
  setQuestionFlares: (on: boolean) => void
  /** 필터를 모두 켠 처음 상태로. */
  resetFilters: () => void
}

const CITY_LIGHTS_KEY = 'earth:cityLights'
const PUBLIC_FLARES_KEY = 'earth:publicFlares'
// 이름이 '축제·행사'였을 때의 키를 그대로 쓴다(D-36). 바꾸면 이미 꺼 둔 사람의 설정이 풀린다.
const NOTICE_FLARES_KEY = 'earth:festivalFlares'
const SUBWAY_LINES_KEY = 'earth:subwayLines'
const AUTO_ROTATE_KEY = 'earth:autoRotate'
const HIDDEN_CATEGORIES_KEY = 'earth:hiddenCategories'
const QUESTION_FLARES_KEY = 'earth:questionFlares'

// 화면 취향일 뿐이라 브라우저에만 둔다. 저장소를 못 쓰는 환경(사생활 보호 창 등)에서는 기본값으로 동작한다.
function readCityLights(): boolean {
  try {
    return localStorage.getItem(CITY_LIGHTS_KEY) === 'on'
  } catch {
    return false
  }
}

/** 따로 끄지 않았으면 켠다. */
function readOnByDefault(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}

function readHiddenCategories(): FlareCategory[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(HIDDEN_CATEGORIES_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((v): v is FlareCategory => typeof v === 'string') : []
  } catch {
    return []
  }
}

function saveHiddenCategories(categories: FlareCategory[]) {
  try {
    localStorage.setItem(HIDDEN_CATEGORIES_KEY, JSON.stringify(categories))
  } catch {
    // 이번 방문 동안만 적용된다.
  }
}

function save(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? 'on' : 'off')
  } catch {
    // 저장 실패는 이번 방문 동안만 적용되는 것으로 충분하다.
  }
}

export const useSettingsStore = create<SettingsState>((set) => ({
  cityLights: readCityLights(),
  setCityLights: (on) => {
    trackAction('settings.change', { key: 'cityLights', on })
    save(CITY_LIGHTS_KEY, on)
    set({ cityLights: on })
  },
  publicFlares: readOnByDefault(PUBLIC_FLARES_KEY),
  setPublicFlares: (on) => {
    trackAction('settings.change', { key: 'publicFlares', on })
    save(PUBLIC_FLARES_KEY, on)
    set({ publicFlares: on })
  },
  noticeFlares: readOnByDefault(NOTICE_FLARES_KEY),
  setNoticeFlares: (on) => {
    trackAction('settings.change', { key: 'noticeFlares', on })
    save(NOTICE_FLARES_KEY, on)
    set({ noticeFlares: on })
  },
  subwayLines: readOnByDefault(SUBWAY_LINES_KEY),
  setSubwayLines: (on) => {
    trackAction('settings.change', { key: 'subwayLines', on })
    save(SUBWAY_LINES_KEY, on)
    set({ subwayLines: on })
  },
  autoRotate: readOnByDefault(AUTO_ROTATE_KEY),
  setAutoRotate: (on) => {
    trackAction('settings.change', { key: 'autoRotate', on })
    save(AUTO_ROTATE_KEY, on)
    set({ autoRotate: on })
  },
  moonlight: 0,
  setMoonlight: (level) => set({ moonlight: Math.min(1, Math.max(0, level)) }),
  hiddenCategories: readHiddenCategories(),
  setCategoryShown: (category, shown) =>
    set((state) => {
      const next = shown
        ? state.hiddenCategories.filter((c) => c !== category)
        : [...new Set([...state.hiddenCategories, category])]
      trackAction('filter.change', { key: category, on: shown })
      saveHiddenCategories(next)
      return { hiddenCategories: next }
    }),
  questionFlares: readOnByDefault(QUESTION_FLARES_KEY),
  setQuestionFlares: (on) => {
    trackAction('filter.change', { key: 'question', on })
    save(QUESTION_FLARES_KEY, on)
    set({ questionFlares: on })
  },
  resetFilters: () => {
    trackAction('filter.reset')
    saveHiddenCategories([])
    save(QUESTION_FLARES_KEY, true)
    save(PUBLIC_FLARES_KEY, true)
    save(NOTICE_FLARES_KEY, true)
    set({ hiddenCategories: [], questionFlares: true, publicFlares: true, noticeFlares: true })
  },
}))
