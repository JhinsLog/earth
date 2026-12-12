import { useEffect, useRef, useState } from 'react'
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

/**
 * 지명·장소 검색(D-34). 입력 중에는 부르지 않고 Enter(검색 단추)를 눌렀을 때만 부른다 — 검색은 OSM Nominatim 공개 서버를
 * 쓰는데 그 정책이 자동 완성을 금지한다. 첫 결과를 바로 지도에 그리고, 다른 후보가 있으면 목록으로 고를 수 있게 둔다.
 */
export default function PlaceSearch({ active, onSelect, onClear }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PlaceResult[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const submit = async () => {
    const q = query.trim()
    if (!q || loading) return
    setLoading(true)
    setMessage(null)
    trackAction('place.search')
    try {
      const { data } = await api.get<PlaceResult[]>('/api/geo/search', { params: { q } })
      setResults(data)
      setOpen(true)
      if (data.length === 0) setMessage('찾는 곳이 없습니다')
      else onSelect(data[0])
    } catch (e) {
      const response = (e as { response?: { data?: { message?: string } } }).response
      setResults([])
      setOpen(true)
      setMessage(response?.data?.message ?? '잠시 후 다시 시도해 주세요.')
    } finally {
      setLoading(false)
    }
  }

  const clear = () => {
    setQuery('')
    setResults([])
    setMessage(null)
    setOpen(false)
    onClear()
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
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 1 && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
          }}
        />
        {loading && <span className="place-search__spinner" aria-label="검색 중" />}
        {!loading && (active || query) && (
          <button type="button" className="place-search__clear" onClick={clear} aria-label="지우기" title="지우기">
            ×
          </button>
        )}
      </form>

      {open && (message || results.length > 1) && (
        <div className="place-search__panel">
          {message && <div className="place-search__message">{message}</div>}
          {results.length > 1 && (
            <ul className="place-search__list">
              {results.map((place, i) => (
                <li key={`${place.latitude},${place.longitude},${i}`}>
                  <button
                    type="button"
                    className={`place-search__item${place === active ? ' place-search__item--active' : ''}`}
                    onClick={() => {
                      onSelect(place)
                      setOpen(false)
                    }}
                  >
                    <span className="place-search__name">{place.name}</span>
                    <span className="place-search__address">{place.address}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* 검색 결과는 OSM 자료다(ODbL). 지도 출처 표기와 별개로 결과 옆에도 밝힌다(Nominatim 이용 정책). */}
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
