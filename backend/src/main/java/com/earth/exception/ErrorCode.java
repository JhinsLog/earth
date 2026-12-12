package com.earth.exception;

import org.springframework.http.HttpStatus;

public enum ErrorCode {
    USER_NOT_FOUND(HttpStatus.NOT_FOUND, "사용자를 찾을 수 없습니다."),
    FLARE_NOT_FOUND(HttpStatus.NOT_FOUND, "플레어를 찾을 수 없습니다."),
    MESSAGE_NOT_FOUND(HttpStatus.NOT_FOUND, "메시지를 찾을 수 없습니다."),
    SUBSCRIPTION_NOT_FOUND(HttpStatus.NOT_FOUND, "구독 정보를 찾을 수 없습니다."),
    INVALID_TOKEN(HttpStatus.UNAUTHORIZED, "유효하지 않은 토큰입니다."),
    LOGIN_REQUIRED(HttpStatus.UNAUTHORIZED, "로그인이 필요합니다."),
    LEVEL_NOT_ENOUGH(HttpStatus.FORBIDDEN, "채팅방 입장에 필요한 레벨이 부족합니다."),
    CHAT_CLOSED(HttpStatus.FORBIDDEN, "이 플레어는 채팅을 열지 않습니다."),
    FORBIDDEN(HttpStatus.FORBIDDEN, "권한이 없습니다."),
    FLARE_RATE_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "1시간 안에 등록할 수 있는 플레어 개수를 초과했습니다."),
    CHAT_RATE_LIMIT_EXCEEDED(HttpStatus.TOO_MANY_REQUESTS, "메시지를 너무 빠르게 보내고 있습니다. 잠시 후 다시 시도해 주세요."),
    CHAT_DUPLICATE_CONTENT(HttpStatus.TOO_MANY_REQUESTS, "같은 내용을 반복해서 보낼 수 없습니다."),
    CONTENT_NOT_ALLOWED(HttpStatus.BAD_REQUEST, "올릴 수 없는 내용이 포함되어 있습니다."),
    CANNOT_BLOCK_SELF(HttpStatus.BAD_REQUEST, "자기 자신은 차단할 수 없습니다."),
    CANNOT_CONFIRM_OWN_FLARE(HttpStatus.BAD_REQUEST, "자신이 등록한 플레어에는 공감할 수 없습니다."),
    ALREADY_CONFIRMED(HttpStatus.CONFLICT, "이미 같은 확인을 남긴 플레어입니다."),
    CONFIRMATION_CLOSED(HttpStatus.FORBIDDEN, "이 플레어는 사실 확인을 받지 않습니다."),
    CANNOT_REPORT_OWN_FLARE(HttpStatus.BAD_REQUEST, "자신이 등록한 플레어는 신고할 수 없습니다. 지우려면 삭제를 쓰세요."),
    ALREADY_REPORTED(HttpStatus.CONFLICT, "이미 신고한 플레어입니다."),
    CATEGORY_NOT_SELECTABLE(HttpStatus.BAD_REQUEST, "이 분류는 공식 기관 발표로만 표시됩니다."),
    REPORT_NOT_ALLOWED(HttpStatus.FORBIDDEN, "공공 정보·공식 안내 플레어는 신고 대상이 아닙니다. 출처의 정보가 바뀌면 함께 바뀝니다."),
    NOT_A_QUESTION(HttpStatus.BAD_REQUEST, "질문 핑에서만 할 수 있습니다."),
    NOT_AN_ANSWER(HttpStatus.BAD_REQUEST, "질문자가 남긴 말에는 누를 수 없습니다. 다른 사람의 답변에만 누를 수 있습니다."),
    CANNOT_MARK_OWN_ANSWER(HttpStatus.BAD_REQUEST, "자신이 남긴 답변에는 누를 수 없습니다."),
    ALREADY_MARKED_HELPFUL(HttpStatus.CONFLICT, "이미 \"도움이 됐어요\"를 누른 답변입니다."),
    CANNOT_FOLD_ACCEPTED_ANSWER(HttpStatus.BAD_REQUEST, "플레어가 된 답변은 접을 수 없습니다."),
    QUESTION_NOT_EDITABLE(HttpStatus.BAD_REQUEST, "질문 핑은 고칠 수 없습니다. 지우고 다시 물어봐 주세요."),
    INVALID_BOUNDS(HttpStatus.BAD_REQUEST, "조회 범위가 올바르지 않습니다."),
    COUNTRY_RESTRICTED(HttpStatus.FORBIDDEN, "로그인하지 않으면 접속한 국가의 플레어만 자세히 볼 수 있습니다."),
    CLIENT_EVENT_RATE_LIMITED(HttpStatus.TOO_MANY_REQUESTS, "로그를 너무 자주 보내고 있습니다."),
    INVALID_NICKNAME(HttpStatus.BAD_REQUEST, "닉네임은 2~16자의 한글·영문·숫자로 정해 주세요."),
    NICKNAME_TAKEN(HttpStatus.CONFLICT, "이미 쓰이고 있거나 너무 비슷한 닉네임입니다."),
    NICKNAME_CHANGE_TOO_SOON(HttpStatus.TOO_MANY_REQUESTS, "닉네임은 30일에 한 번 바꿀 수 있습니다."),
    INVALID_PLACE_QUERY(HttpStatus.BAD_REQUEST, "검색어는 1~80자로 입력해 주세요."),
    PLACE_SEARCH_RATE_LIMITED(HttpStatus.TOO_MANY_REQUESTS, "검색을 너무 자주 하고 있습니다. 잠시 후 다시 시도해 주세요."),
    PLACE_SEARCH_BUSY(HttpStatus.SERVICE_UNAVAILABLE, "검색이 몰리고 있습니다. 잠시 후 다시 시도해 주세요."),
    PLACE_NOT_FOUND(HttpStatus.NOT_FOUND, "찾는 곳이 없습니다."),
    PLACE_SEARCH_UNAVAILABLE(HttpStatus.BAD_GATEWAY, "지금은 검색할 수 없습니다. 잠시 후 다시 시도해 주세요.");

    private final HttpStatus status;
    private final String defaultMessage;

    ErrorCode(HttpStatus status, String defaultMessage) {
        this.status = status;
        this.defaultMessage = defaultMessage;
    }

    public HttpStatus status() {
        return status;
    }

    public String defaultMessage() {
        return defaultMessage;
    }
}
