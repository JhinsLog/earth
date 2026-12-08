import { useState, type ReactNode } from 'react'
import { trackAction } from '../../lib/telemetry'
import { markTipSeen, tipSeen } from './tipStorage'
import './OnceTip.css'

/**
 * 처음 그 행동을 할 때 한 번만 뜨는 말풍선. 첫 방문에 전체 사용법을 늘어놓지 않고, 필요한 순간에 그 자리에서만 알린다
 * (첫 화면 라스를 가리지 않고, 읽고 잊는 일을 줄인다).
 *
 * 본 것은 브라우저에만 기억한다(서버로 보내지 않는다). 저장이 막힌 브라우저에서는 다시 뜰 수 있지만, 안 뜨는 것보다 낫다.
 */

interface Props {
  id: string
  children: ReactNode
  /** 화면 아래 가운데 떠 있는 말풍선인가(지도), 패널·창 안에 끼워 넣는 말풍선인가. */
  floating?: boolean
}

export default function OnceTip({ id, children, floating = false }: Props) {
  // 처음 그릴 때 한 번만 읽는다. 닫으면 이 화면에서는 다시 뜨지 않는다.
  const [open, setOpen] = useState(() => !tipSeen(id))
  if (!open) return null

  const close = () => {
    markTipSeen(id)
    trackAction('tip.close', { id })
    setOpen(false)
  }

  return (
    <div className={`once-tip${floating ? ' once-tip--floating' : ''}`} role="note">
      <span className="once-tip__text">{children}</span>
      <button className="once-tip__ok" onClick={close}>
        확인
      </button>
    </div>
  )
}
