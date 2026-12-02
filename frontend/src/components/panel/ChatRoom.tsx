import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { onReconnect, publish, subscribeTopic } from '../../lib/ws'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import type { ChatMessage } from '../../types'
import { trackAction } from '../../lib/telemetry'
import './ChatRoom.css'

/**
 * 질문 핑의 대화일 때 필요한 것(D-28). 없으면 보통 플레어의 대화다.
 * 질문자가 아닌 사람의 메시지가 답변이고, 답변에만 "도움이 됐어요"·"아니에요"(질문자만)와 "질문자 확인 전/확인함"이 붙는다.
 */
export interface QuestionContext {
  askerId: number
  /** 아직 답을 기다리는지(플레어로 바뀌기 전). */
  open: boolean
  answerMessageId: number | null
  askerSeenMessageId: number | null
}

interface Props {
  flareId: number
  question?: QuestionContext
}

export default function ChatRoom({ flareId, question }: Props) {
  const user = useAuthStore((s) => s.user)
  const blockedIds = useBlockStore((s) => s.blockedIds)
  const blockUser = useBlockStore((s) => s.block)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => trackAction('chat.open', { flareId }), [flareId])

  useEffect(() => {
    let cancelled = false
    const unsubscribers: Array<() => void> = []

    const track = (pending: Promise<() => void>) => {
      pending
        .then((unsubscribe) => {
          if (cancelled) unsubscribe()
          else unsubscribers.push(unsubscribe)
        })
        .catch(() => {
          if (!cancelled) setError('실시간 연결에 실패했습니다. 페이지를 새로고침 해주세요.')
        })
    }

    // 끊긴 동안 온 메시지는 실시간으로 다시 오지 않는다. 재연결될 때마다 내역을 다시 받아
    // 이미 받은 것과 id로 합친다. 합치지 않고 교체하면 그사이 실시간으로 받은 것이 잠깐 사라질 수 있다.
    const loadHistory = () =>
      api
        .get<ChatMessage[]>(`/api/flares/${flareId}/chat`)
        .then(({ data }) => {
          if (cancelled) return
          setMessages((prev) => {
            const byId = new Map(prev.map((m) => [m.id, m]))
            data.forEach((m) => byId.set(m.id, m))
            return [...byId.values()].sort((a, b) => a.id - b.id)
          })
        })
        .catch(() => {
          if (!cancelled) setError('대화 내역을 불러오지 못했습니다.')
        })
    loadHistory()
    unsubscribers.push(onReconnect(() => {
      setError(null)
      loadHistory()
    }))

    track(
      subscribeTopic(`/topic/chat.${flareId}`, (msg) => {
        const chatMessage = JSON.parse(msg.body) as ChatMessage
        // 같은 채널로 새 메시지와 바뀐 메시지(도움이 됐어요 수·접힘, D-28)가 함께 온다. id로 바꿔 끼운다 — 재연결로 같은 메시지가
        // 두 번 와도 하나로 남는다. helpfulByMe는 전파에서 늘 false라 내 화면의 값을 지킨다.
        setMessages((prev) => {
          const existing = prev.find((m) => m.id === chatMessage.id)
          if (!existing) return [...prev, chatMessage]
          return prev.map((m) => (m.id === chatMessage.id ? { ...chatMessage, helpfulByMe: m.helpfulByMe } : m))
        })
      }),
    )

    // 서버가 메시지를 거절한 사유를 보낸 사람에게만 돌려주는 채널.
    // 이걸 구독하지 않으면 전송 실패가 아무 흔적도 남기지 않고 사라진다.
    track(
      subscribeTopic('/user/queue/errors', (msg) => {
        const body = JSON.parse(msg.body) as { message?: string }
        setError(body.message ?? '메시지 전송에 실패했습니다.')
      }),
    )

    return () => {
      cancelled = true
      unsubscribers.forEach((unsubscribe) => unsubscribe())
    }
  }, [flareId])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages])

  const send = async () => {
    const content = draft.trim()
    if (!content || sending) return
    setError(null)
    setSending(true)
    try {
      await publish(`/app/chat.${flareId}.send`, { content })
      // 보낸 메시지는 서버를 한 바퀴 돌아 /topic으로 되돌아올 때 목록에 나타난다.
      // 화면에 떴다는 것 자체가 실제로 저장·전파됐다는 뜻이다.
      setDraft('')
    } catch {
      setError('연결이 끊겨 메시지를 보내지 못했습니다. 다시 연결되면 보내 주세요.')
    } finally {
      setSending(false)
    }
  }

  const isAsker = question != null && user?.id === question.askerId

  // 질문자가 대화를 보고 있으면 "여기까지 읽었다"를 알린다. 다른 답변자는 이것으로 "질문자 확인 전/확인함"을 본다.
  // 앞으로만 간다(서버도 그렇다). 이미 알린 것보다 새 메시지가 있을 때만 보낸다.
  const lastId = messages.length > 0 ? messages[messages.length - 1].id : null
  const seenId = question?.askerSeenMessageId ?? null
  useEffect(() => {
    if (!isAsker || lastId == null || (seenId != null && lastId <= seenId)) return
    api.post(`/api/flares/${flareId}/question/seen`, null, { params: { messageId: lastId } }).catch(() => {
      // 읽음 표시는 놓쳐도 다음 메시지 때 다시 보낸다. 사용자에게 알릴 일이 아니다.
    })
  }, [isAsker, lastId, seenId, flareId])

  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const replace = (updated: ChatMessage) =>
    setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
  const toggleHelpful = async (m: ChatMessage) => {
    setError(null)
    try {
      const url = `/api/flares/${flareId}/chat/${m.id}/helpful`
      const { data } = m.helpfulByMe ? await api.delete<ChatMessage>(url) : await api.post<ChatMessage>(url)
      replace(data)
    } catch (e) {
      const message = (e as { response?: { data?: { message?: string } } }).response?.data?.message
      setError(message ?? '처리하지 못했습니다. 다시 시도해 주세요.')
    }
  }
  const toggleFold = async (m: ChatMessage) => {
    setError(null)
    try {
      const url = `/api/flares/${flareId}/chat/${m.id}/fold`
      const { data } = m.folded ? await api.delete<ChatMessage>(url) : await api.post<ChatMessage>(url)
      replace(data)
    } catch (e) {
      const message = (e as { response?: { data?: { message?: string } } }).response?.data?.message
      setError(message ?? '처리하지 못했습니다. 다시 시도해 주세요.')
    }
  }

  // 차단한 사람의 메시지는 받아도 보여 주지 않는다. 차단을 풀면 그대로 다시 보인다.
  const visibleMessages = messages.filter((m) => !blockedIds.has(m.userId))

  const confirmBlock = async (m: ChatMessage) => {
    if (!window.confirm(`${m.nickname}님을 차단할까요? 이 사람의 플레어와 채팅이 보이지 않습니다. 설정에서 풀 수 있습니다.`)) return
    try {
      await blockUser(m.userId, m.nickname)
    } catch {
      setError('차단하지 못했습니다. 다시 시도해 주세요.')
    }
  }

  return (
    <div className="chat-room">
      <div className="chat-room__list" ref={listRef}>
        <div className="chat-room__messages">
          {visibleMessages.length === 0 && <p className="chat-room__empty">아직 대화가 없습니다.</p>}
          {visibleMessages.map((m) => {
            const mine = m.userId === user?.id
            return (
              <div key={m.id} className={`chat-room__message${mine ? ' chat-room__message--mine' : ''}`}>
                {/* 내 메시지는 오른쪽 정렬만으로 이미 구분되므로 닉네임을 반복하지 않는다. */}
                {/* 닉네임을 누르면 차단할 수 있다. 로그인한 사람만 차단 목록을 가진다. */}
                {!mine &&
                  (user ? (
                    <button
                      className="chat-room__nickname chat-room__nickname--action"
                      onClick={() => confirmBlock(m)}
                      title="눌러서 차단"
                    >
                      {m.nickname}
                    </button>
                  ) : (
                    <span className="chat-room__nickname">{m.nickname}</span>
                  ))}
                {(() => {
                  const isAnswer = question != null && m.userId !== question.askerId
                  const accepted = question?.answerMessageId === m.id
                  const hidden = m.folded && !expanded.has(m.id)
                  return (
                    <>
                      {accepted && <span className="chat-room__badge">플레어가 된 답변</span>}
                      <span className={`chat-room__content${m.folded ? ' chat-room__content--folded' : ''}`}>
                        {hidden ? '질문자가 "아니에요"라고 한 답변입니다.' : m.content}
                      </span>
                      {m.folded && (
                        <button
                          className="chat-room__link"
                          onClick={() =>
                            setExpanded((prev) => {
                              const next = new Set(prev)
                              if (next.has(m.id)) next.delete(m.id)
                              else next.add(m.id)
                              return next
                            })
                          }
                        >
                          {hidden ? '▾ 펼침' : '▴ 접음'}
                        </button>
                      )}
                      {isAnswer && (
                        <span className="chat-room__answer-meta">
                          {/* 답변자가 "아직 안 본 것"과 "보고도 고르지 않은 것"을 가를 수 있게(D-28). 질문자 본인에게는 필요 없다. */}
                          {!isAsker && question.open && (
                            <span className="chat-room__seen">
                              {question.askerSeenMessageId != null && m.id <= question.askerSeenMessageId
                                ? '질문자 확인함'
                                : '질문자 확인 전'}
                            </span>
                          )}
                          {user && !mine ? (
                            <button
                              className={`chat-room__helpful${m.helpfulByMe ? ' is-on' : ''}`}
                              onClick={() => toggleHelpful(m)}
                              aria-pressed={m.helpfulByMe ?? false}
                              title={isAsker && question.open ? '이 답변으로 질문이 플레어가 됩니다' : undefined}
                            >
                              👍 도움이 됐어요 {m.helpfulCount ?? 0}
                            </button>
                          ) : (
                            <span className="chat-room__helpful-count">👍 {m.helpfulCount ?? 0}</span>
                          )}
                          {isAsker && !accepted && (
                            <button className="chat-room__link" onClick={() => toggleFold(m)}>
                              {m.folded ? '취소' : '아니에요'}
                            </button>
                          )}
                        </span>
                      )}
                    </>
                  )
                })()}
              </div>
            )
          })}
        </div>
      </div>

      {error && <p className="chat-room__error">{error}</p>}

      {user ? (
        <div className="chat-room__composer">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder={
              question?.open
                ? isAsker
                  ? '덧붙일 말 (답변이 아니라 질문자의 말로 보입니다)'
                  : '현장 소식을 알려 주세요. 새 소식은 언제든 환영해요'
                : '메시지 입력...'
            }
            maxLength={500}
          />
          <button onClick={send} disabled={sending}>
            {sending ? '전송 중' : '전송'}
          </button>
        </div>
      ) : (
        <p className="chat-room__login-hint">채팅에 참여하려면 로그인이 필요합니다.</p>
      )}
    </div>
  )
}
