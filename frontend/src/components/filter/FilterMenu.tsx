import { useEffect, useRef, useState } from 'react'
import { useSettingsStore } from '../../store/settingsStore'
import { FILTER_CATEGORIES, FLARE_CATEGORY_LABEL } from '../../types'
import { trackAction } from '../../lib/telemetry'
import '../settings/SettingsMenu.css'
import './FilterMenu.css'

interface Props {
  /** 필터 때문에 지금 숨겨진 플레어 수. 0보다 크면 단추 위에 알린다. */
  hiddenCount: number
}

/**
 * 무엇을 볼지 고르는 필터(D-31). 지도에는 플레어에 글자·그림을 붙이지 않고 빛만 두므로, 원하는 플레어만 남기는 일은 여기서 한다.
 * 옵션(SettingsMenu)은 지구를 어떻게 볼지(자전·달빛 등)라 따로 둔다.
 * 거르는 기준은 분류 하나뿐이다(D-37). 출처(질문·공공 정보·공식 안내) 스위치가 따로 있을 때는 '레저'를 켜도 '공식 안내'가 꺼져 있으면
 * 스키장 개장이 안 보였다.
 * 모양과 여닫는 방식은 옵션과 같게 하려고 옵션의 스타일을 함께 쓴다.
 */
export default function FilterMenu({ hiddenCount }: Props) {
  const { hiddenCategories, setCategoryShown, toggleAllCategories } = useSettingsStore()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const active = hiddenCategories.length > 0

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const row = (key: string, label: string, checked: boolean, onChange: (on: boolean) => void) => (
    <label className="settings__row" key={key}>
      <span className="settings__label">{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="settings__switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )

  return (
    <div className="settings filter" ref={rootRef}>
      {/* 필터로 숨긴 것이 있다는 표시. 없으면 "오늘은 아무 일도 없네"로 오해할 수 있다. */}
      {active && !open && hiddenCount > 0 && (
        <button className="filter__notice" onClick={() => setOpen(true)}>
          필터 적용 중 · {hiddenCount}개 숨김
        </button>
      )}
      <button
        className={`settings__button${active ? ' filter__button--active' : ''}`}
        onClick={() => {
          if (!open) trackAction('filter.open')
          setOpen((v) => !v)
        }}
        aria-label="필터"
        aria-expanded={open}
        title="필터"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path fill="currentColor" d="M3 5.5A1.5 1.5 0 0 1 4.5 4h15a1.5 1.5 0 0 1 1.15 2.46L15 13.2V19a1 1 0 0 1-1.45.9l-3-1.5A1 1 0 0 1 10 17.5v-4.3L3.35 6.46A1.5 1.5 0 0 1 3 5.5z" />
        </svg>
      </button>
      {open && (
        <div className="settings__panel" role="dialog" aria-label="필터">
          <div className="settings__title">필터</div>
          <div className="settings__rows">
            {FILTER_CATEGORIES.map((category) =>
              row(category, FLARE_CATEGORY_LABEL[category], !hiddenCategories.includes(category), (on) =>
                setCategoryShown(category, on),
              ),
            )}
          </div>
          {/* 숨긴 것이 있으면 모두 켜고, 모두 켜져 있으면 모두 끈다 — 몇 개만 남길 때 하나씩 끄지 않아도 된다. */}
          <button
            className={`filter__reset${active ? '' : ' filter__reset--on'}`}
            onClick={() => toggleAllCategories(FILTER_CATEGORIES)}
            aria-pressed={!active}
          >
            전체
          </button>
        </div>
      )}
    </div>
  )
}
