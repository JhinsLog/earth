import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api } from '../../lib/api'
import { trackAction } from '../../lib/telemetry'
import type { PlaceResult } from '../../types'
import './PlaceSearch.css'

interface Props {
  /** 지금 지도에 표시 중인 곳. 있으면 지우기 단추를 보인다. */
  active: PlaceResult | null
  onSelect: (place: PlaceResult) => void
  onClear: () => void
}

/** 마지막 글자를 친 뒤 이만큼 멈추면 후보를 부른다. 글자마다 부르면 한글 조합 중간("ㄱ", "과")까지 나간다. */
const SUGGEST_DEBOUNCE_MS = 250

/**
 * 지명·장소 검색(D-34)과 입력 중 후보(D-35).
 * - 글자를 치면 지역·역 후보를 다섯 개까지 띄운다(서버가 Photon에서 받는다). 후보를 누르거나 화살표로 고르고 Enter.
 * - 후보를 고르지 않고 Enter면 전체 검색(Nominatim)이다. 건물·학교처럼 후보에 없는 곳은 이쪽으로 찾는다.
 * - 후보 중 지역은 경계 없이 온다. 고를 때 그 하나의 경계만 받는다.
 */
export default function PlaceSearch({ active, onSelect, onClear }: Props) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<PlaceResult[]>([])
  /** suggest: 입력 중 후보, results: Enter 검색 결과. 둘 다 같은 목록 모양으로 보인다. */
  const [mode, setMode] = useState<'suggest' | 'results'>('suggest')
  const [highlight, setHighlight] = useState(-1)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /** 후보를 골라 입력창을 그 이름으로 바꿨을 때는 다시 후보를 부르지 않는다. */
  const skipSuggestRef = useRef(false)
  /** 늦게 도착한 옛 응답이 새 글자의 후보를 덮지 않게 요청마다 번호를 붙인다. */
  const suggestSeqRef = useRef(0)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  useEffect(() => {
    if (skipSuggestRef.current) {
      skipSuggestRef.current = false
      return
    }
    const q = query.trim()
    const seq = ++suggestSeqRef.current
    if (!q) return
    const timer = window.setTimeout(() => {
      api
        .get<PlaceResult[]>('/api/geo/suggest', { params: { q } })
        .then(({ data }) => {
          if (seq !== suggestSeqRef.current) return
          setMode('suggest')
          setItems(data)
          setHighlight(-1)
          setMessage(null)
          setOpen(data.length > 0)
        })
        // 후보는 거들 뿐이다. 실패(한도 초과 등)해도 알리지 않고 Enter 검색은 그대로 된다.
        .catch(() => {})
    }, SUGGEST_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  const showMessage = (text: string) => {
    setItems([])
    setMessage(text)
    setOpen(true)
  }

  const errorText = (e: unknown) =>
    (e as { response?: { data?: { message?: string } } }).response?.data?.message ?? '잠시 후 다시 시도해 주세요.'

  /** 후보·결과 하나를 지도에 올린다. 후보의 지역은 경계를 받아 온 뒤에 올린다. */
  const choose = async (place: PlaceResult) => {
    skipSuggestRef.current = place.name !== query
    suggestSeqRef.current++
    setQuery(place.name)
    setOpen(false)
    if (place.kind === 'AREA' && !place.geometry && place.osmRef) {
      setLoading(true)
      try {
        const { data } = await api.get<PlaceResult>('/api/geo/place', { params: { ref: place.osmRef } })
        onSelect(data)
      } catch (e) {
        // 경계를 못 받아도 그곳으로는 데려간다(bbox만 있는 지역은 지도가 화면만 맞춘다).
        onSelect(place)
        showMessage(errorText(e))
      } finally {
        setLoading(false)
      }
      return
    }
    onSelect(place)
  }

  const submit = async () => {
    const q = query.trim()
    if (!q || loading) return
    suggestSeqRef.current++ // 아직 오지 않은 후보가 검색 결과를 덮지 않게
    setLoading(true)
    setMessage(null)
    trackAction('place.search')
    try {
      const { data } = await api.get<PlaceResult[]>('/api/geo/search', { params: { q } })
      setMode('results')
      setItems(data)
      setHighlight(-1)
      if (data.length === 0) showMessage('찾는 곳이 없습니다')
      else {
        onSelect(data[0])
        // 첫 결과는 이미 지도에 올렸다. 다른 후보가 있을 때만 목록을 남긴다.
        setOpen(data.length > 1)
      }
    } catch (e) {
      showMessage(errorText(e))
    } finally {
      setLoading(false)
    }
  }

  const clear = () => {
    suggestSeqRef.current++
    setQuery('')
    setItems([])
    setMessage(null)
    setOpen(false)
    onClear()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 한글 조합 중의 Enter·화살표는 조합을 끝내는 키다. 그때 고르면 마지막 글자가 빠진 채로 간다.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open || items.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => (h + 1) % items.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => (h <= 0 ? items.length - 1 : h - 1))
    } else if (e.key === 'Enter' && highlight >= 0) {
      e.preventDefault()
      trackAction(mode === 'suggest' ? 'place.suggest.pick' : 'place.search.pick')
      void choose(items[highlight])
    }
  }

  return (
    <div className="place-search" ref={rootRef}>
      <form
        className="place-search__form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <svg className="place-search__icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M15 15l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          className="place-search__input"
          type="search"
          enterKeyHint="search"
          maxLength={80}
          placeholder="지역·장소"
          aria-label="검색"
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls="place-search-list"
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            // 다 지우면 후보도 닫는다. 지도에 올린 곳은 그대로 둔다(지우기 단추가 따로 있다).
            if (!e.target.value.trim()) {
              setItems([])
              setOpen(false)
            }
          }}
          onFocus={() => items.length > 0 && setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {loading && <span className="place-search__spinner" aria-label="검색 중" />}
        {!loading && (active || query) && (
          <button type="button" className="place-search__clear" onClick={clear} aria-label="지우기" title="지우기">
            ×
          </button>
        )}
      </form>

      {open && (message || items.length > 0) && (
        <div className="place-search__panel">
          {message && <div className="place-search__message">{message}</div>}
          {items.length > 0 && (
            <ul className="place-search__list" id="place-search-list" role="listbox">
              {items.map((place, i) => (
                <li key={`${place.kind}:${place.latitude},${place.longitude}:${i}`} role="option" aria-selected={i === highlight}>
                  <button
                    type="button"
                    className={`place-search__item${i === highlight || place === active ? ' place-search__item--active' : ''}`}
                    onMouseEnter={() => setHighlight(i)}
                    onClick={() => {
                      trackAction(mode === 'suggest' ? 'place.suggest.pick' : 'place.search.pick')
                      void choose(place)
                    }}
                  >
                    <span className="place-search__name">{place.name}</span>
                    {place.address && <span className="place-search__address">{place.address}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* 후보·결과는 OSM 자료다(ODbL). 지도 출처 표기와 별개로 결과 옆에도 밝힌다(Nominatim·Photon 이용 조건). */}
          <a
            className="place-search__credit"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            © OpenStreetMap 기여자
          </a>
        </div>
      )}
    </div>
  )
}
