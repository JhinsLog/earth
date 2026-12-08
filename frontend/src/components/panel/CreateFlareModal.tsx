import { useState } from 'react'
import { api } from '../../lib/api'
import { FLARE_CATEGORY_LABEL, USER_FLARE_CATEGORIES, type Flare, type FlareCategory } from '../../types'
import OnceTip from '../tip/OnceTip'
import './CreateFlareModal.css'

interface Props {
  latitude: number
  longitude: number
  onClose: () => void
  onCreated: (flare: Flare) => void
  onDelete: () => void
}

export default function CreateFlareModal({
  latitude,
  longitude,
  onClose,
  onCreated,
  onDelete,
}: Props) {
  // 만드는 방법은 두 가지다(D-28): 본 사람이 바로 올리는 플레어, 궁금한 사람이 먼저 여는 질문 핑.
  const [mode, setMode] = useState<'flare' | 'question'>('flare')
  const [question, setQuestion] = useState('')
  // 질문은 무슨 일인지 몰라서 묻는 것이라 분류를 강요하지 않는다. 비워 두면 서버가 기타로 둔다.
  const [questionCategory, setQuestionCategory] = useState<FlareCategory | ''>('')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [category, setCategory] = useState<FlareCategory>('FIRE')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submitQuestion = async () => {
    if (!question.trim()) {
      setError('무엇이 궁금한지 적어 주세요.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const { data } = await api.post<Flare>('/api/flares/questions', {
        question: question.trim(),
        category: questionCategory || null,
        latitude,
        longitude,
      })
      onCreated(data)
      onClose()
    } catch (e) {
      const response = (e as { response?: { status?: number; data?: { message?: string } } }).response
      if (response?.status === 429 || response?.status === 400) {
        setError(response.data?.message ?? '잠시 후 다시 시도해 주세요.')
      } else {
        setError('질문을 올리지 못했습니다. 다시 시도해 주세요.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const submit = async () => {
    if (mode === 'question') return submitQuestion()
    // 내용을 입력해야 플레어가 확정된다. 그 전까지는 본인 화면의 임시 플레어로만 존재한다.
    if (!title.trim() || !content.trim()) {
      setError('제목과 내용을 모두 입력해야 플레어가 만들어집니다.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const { data } = await api.post<Flare>('/api/flares', {
        title: title.trim(),
        content: content.trim(),
        category,
        latitude,
        longitude,
      })
      onCreated(data)
      onClose()
    } catch (e) {
      // 서버가 1시간 등록 제한(429)이나 검열(400)로 거절했다면 그 사유를 그대로 보여준다.
      // 사유 없이 "실패"만 보이면 사용자는 무엇을 고쳐야 하는지 모른다.
      const response = (e as { response?: { status?: number; data?: { message?: string } } }).response
      if (response?.status === 429 || response?.status === 400) {
        setError(response.data?.message ?? '잠시 후 다시 시도해 주세요.')
      } else {
        setError('플레어 등록에 실패했습니다. 다시 시도해 주세요.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="create-modal__backdrop" onClick={onClose}>
      <div className="create-modal" onClick={(e) => e.stopPropagation()}>
        <div className="create-modal__modes" role="tablist" aria-label="만드는 방법">
          <button
            role="tab"
            aria-selected={mode === 'flare'}
            className={`create-modal__mode${mode === 'flare' ? ' is-on' : ''}`}
            onClick={() => setMode('flare')}
          >
            플레어
          </button>
          <button
            role="tab"
            aria-selected={mode === 'question'}
            className={`create-modal__mode${mode === 'question' ? ' is-on' : ''}`}
            onClick={() => setMode('question')}
          >
            질문
          </button>
        </div>
        <OnceTip id="create">
          <strong>플레어</strong>는 지금 보고 있는 일, <strong>질문</strong>은 궁금한 일을 남깁니다. 질문은 "도움이 됐어요"를
          받은 답변이 플레어가 됩니다.
        </OnceTip>
        <h3>{mode === 'flare' ? '이 위치에서 무슨 일이 있었나요?' : '이 근처에서 무엇이 궁금한가요?'}</h3>
        <p className="create-modal__coords">
          {latitude.toFixed(4)}, {longitude.toFixed(4)}
        </p>

        {mode === 'flare' ? (
          <>
            <select value={category} onChange={(e) => setCategory(e.target.value as FlareCategory)}>
              {USER_FLARE_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {FLARE_CATEGORY_LABEL[value]}
                </option>
              ))}
            </select>

            {/* 우클릭으로 찍자마자 열리므로 바로 제목을 쓸 수 있게 한다. */}
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="제목 (최대 80자)"
              maxLength={80}
            />

            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="내용 (필수 — 입력해야 플레어가 만들어집니다)"
              maxLength={1000}
              rows={4}
            />
          </>
        ) : (
          <>
            <textarea
              autoFocus
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="예: 소방차가 많이 지나가는데 주변에 무슨 일 있나요?"
              maxLength={80}
              rows={3}
            />
            <select
              value={questionCategory}
              onChange={(e) => setQuestionCategory(e.target.value as FlareCategory | '')}
            >
              <option value="">분류 모름 (기타)</option>
              {USER_FLARE_CATEGORIES.filter((value) => value !== 'ETC').map((value) => (
                <option key={value} value={value}>
                  {FLARE_CATEGORY_LABEL[value]}
                </option>
              ))}
            </select>
            <p className="create-modal__hint">
              지도에 빛살 없는 불씨로 표시됩니다. 답변이 "도움이 됐어요"를 받으면 플레어로 타오릅니다. 위치는 물어볼 자리이며, 내 위치는
              보내지 않습니다.
            </p>
          </>
        )}

        {error && <p className="create-modal__error">{error}</p>}

        <div className="create-modal__actions">
          <button className="create-modal__delete" onClick={onDelete} disabled={submitting}>
            플레어 삭제
          </button>
          <div className="create-modal__actions-right">
            <button className="create-modal__cancel" onClick={onClose}>
              취소
            </button>
            <button
              className="create-modal__submit"
              onClick={submit}
              disabled={submitting}
            >
              {submitting ? '등록 중...' : '등록'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
