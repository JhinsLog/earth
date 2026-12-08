/** Guide.tsx가 듣는 이벤트. 컴포넌트끼리 상태를 나누지 않으려고 이벤트로 부른다. */
export const GUIDE_OPEN_EVENT = 'earth:guide-open'

/** 가이드를 다시 연다(옵션의 '가이드'). */
export function openGuide() {
  window.dispatchEvent(new Event(GUIDE_OPEN_EVENT))
}
