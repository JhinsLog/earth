-- 질문 핑(D-28). 그 자리에 없는 사람이 먼저 "무슨 일 있나요?"를 묻고, 답이 인정받으면 플레어로 바뀐다.
--
-- 질문도 flares의 한 행이다. 위치·수명·국가 판정·채팅방·신고·만료 전파를 플레어와 그대로 같이 쓰고, 다른 점만 컬럼으로 갈라 둔다.
-- 따로 테이블을 두면 지도 조회·채팅·검열·만료가 전부 두 갈래가 된다.

-- 처음에 무엇으로 만들어졌나. 플레어로 바뀐(승급한) 질문도 QUESTION으로 남는다 — "질문에서 시작한 플레어"라는 이력이 화면과 정산에 필요하다.
ALTER TABLE flares
    ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'FLARE'
        CHECK (kind IN ('FLARE', 'QUESTION'));
-- 플레어로 바뀐 시각. NULL이면 아직 답을 기다리는 질문이다.
ALTER TABLE flares ADD COLUMN promoted_at TIMESTAMPTZ;
-- 플레어로 바뀌게 한 답변. chat_messages가 flares를 참조하므로 여기서는 외래 키를 걸지 않는다(서로 참조하면 지우는 순서가 꼬인다).
ALTER TABLE flares ADD COLUMN answer_message_id BIGINT;
-- 질문자가 어디까지 읽었나(마지막으로 본 메시지 ID). 다른 답변자에게 "질문자 확인 전/확인함"을 보여 주는 근거다.
-- 시각이 아니라 메시지 ID로 둔다 — 질문자가 언제 접속했는지까지 드러낼 이유가 없다.
ALTER TABLE flares ADD COLUMN asker_seen_message_id BIGINT;
-- 질문자가 "더 궁금해요"를 눌렀나. 읽었는데 채택하지 않은 것이 "부족해서"인지 다른 답변자가 알 수 있게 한다. 승급하면 내려간다.
ALTER TABLE flares ADD COLUMN asker_wants_more BOOLEAN NOT NULL DEFAULT FALSE;

-- 답변의 "도움이 됐어요" 수. 플레어의 confirm_count처럼 대화 목록에서 메시지마다 COUNT를 돌리지 않게 비정규화한다.
ALTER TABLE chat_messages ADD COLUMN helpful_count INT NOT NULL DEFAULT 0;
-- 질문자가 "아니에요"로 접은 시각. 지우지 않는다 — 질문자가 듣고 싶지 않았을 뿐 사실일 수 있어, 다른 사람은 펼쳐 볼 수 있다.
ALTER TABLE chat_messages ADD COLUMN folded_at TIMESTAMPTZ;

-- "도움이 됐어요". 한 사람은 한 답변에 한 번(유니크). 같은 사람이 여러 번 눌러 혼자 플레어로 올리는 것을 막는다.
CREATE TABLE chat_message_helpfuls
(
    id         BIGSERIAL PRIMARY KEY,
    message_id BIGINT      NOT NULL REFERENCES chat_messages (id),
    user_id    BIGINT      NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_chat_message_helpfuls_message_user UNIQUE (message_id, user_id)
);
CREATE INDEX idx_chat_message_helpfuls_user ON chat_message_helpfuls (user_id, message_id);
