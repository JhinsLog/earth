package com.earth.domain.flare;

/**
 * 플레어가 처음에 무엇으로 만들어졌나(V18, D-28).
 *
 * <p>질문에서 시작해 답이 인정받은 플레어도 QUESTION으로 남는다. 답을 기다리는 중인지는 {@link Flare#isOpenQuestion}이 승급 시각으로
 * 가른다. 종류를 FLARE로 바꿔 버리면 "질문에서 시작한 플레어"라는 이력과 경험치를 받을 사람(답변자)을 잃는다.
 */
public enum FlareKind {
    /** 본 사람이 바로 올린 정보 플레어. */
    FLARE,
    /** 궁금한 사람이 먼저 연 질문 핑. 지도에는 '?'로 보이고, 답이 인정받으면 플레어로 빛난다. */
    QUESTION
}
