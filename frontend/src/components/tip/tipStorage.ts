/** 한 번만 뜨는 말풍선(OnceTip)을 봤는지. 브라우저에만 기억한다. */
const KEY_PREFIX = 'earth.tip.'

export function tipSeen(id: string): boolean {
  try {
    return window.localStorage.getItem(KEY_PREFIX + id) === '1'
  } catch {
    return false
  }
}

/** 말풍선을 닫은 것으로 기억한다. 말풍선이 안내한 행동을 실제로 했을 때도 부른다(다시 알릴 필요가 없다). */
export function markTipSeen(id: string) {
  try {
    window.localStorage.setItem(KEY_PREFIX + id, '1')
  } catch {
    // 저장이 막힌 브라우저. 다음에 다시 뜰 뿐이다.
  }
}
