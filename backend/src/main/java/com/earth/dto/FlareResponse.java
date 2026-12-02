package com.earth.dto;

import com.earth.domain.flare.ConfirmationKind;
import com.earth.domain.flare.Flare;
import com.earth.domain.flare.FlareCategory;
import com.earth.domain.flare.FlareKind;
import com.earth.domain.flare.FlareOrigin;
import com.earth.domain.flare.FlareStatus;

import java.time.Instant;

public record FlareResponse(
        Long id,
        String title,
        String content,
        FlareCategory category,
        FlareStatus status,
        double latitude,
        double longitude,
        Long authorId,
        String authorNickname,
        Instant createdAt,
        Instant updatedAt,
        Instant expiresAt,
        /** "나도 봤어요"를 누른 사람 수. 플레어의 크기·밝기와 수명에 반영된다. */
        int confirmCount,
        /** "끝났어요"를 누른 사람 수. 지금은 수만 보여 준다(D-20). */
        int endedCount,
        /** "사실과 달라요"를 누른 사람 수. 지금은 수만 보여 준다(D-20). */
        int disputedCount,
        /**
         * 지금 보고 있는 사용자가 이미 공감했는지.
         *
         * <p>비로그인이거나 실시간 전파처럼 특정 사용자를 알 수 없는 경로에서는 false다.
         * 화면은 이 값으로 공감 버튼의 눌림 상태를 정한다.
         */
        boolean confirmedByMe,
        /**
         * 지금 보고 있는 사용자가 남긴 사실 확인의 종류. 없으면 null. confirmedByMe는 이 값이 SEEN인지와 같다
         * (이 필드가 없던 화면과의 호환용으로 남겨 둔다). 전파(실시간)에서는 받는 사람마다 달라 늘 null이다.
         */
        ConfirmationKind myConfirmation,
        /** 플레어가 속한 국가(ISO 3166-1 alpha-2). 공해 등은 null. */
        String countryCode,
        /**
         * 위치와 존재만 담긴 응답인지. 비로그인 사용자가 접속 국가 밖의 플레어를 볼 때 true이고, 이때 제목·내용·
         * 분류·작성자·공감 수는 비어 있다. 화면은 이 플레어를 중립색으로 그리고 상세를 열지 않는다.
         */
        boolean restricted,
        /** 플레어를 만든 주체(사용자·외부 데이터). 제한된 응답에서는 null. */
        FlareOrigin origin,
        /** 채팅방을 여는지({@link Flare#isChatOpen}). 화면은 false면 채팅을 그리지 않는다. 서버도 메시지를 거절한다. */
        boolean chatOpen,
        /** 사실 확인을 받는지({@link Flare#acceptsConfirmations}). false면 화면이 버튼을 그리지 않는다. 서버도 거절한다. */
        boolean confirmationsOpen,
        /** 정보 플레어(FLARE)인지 질문 핑에서 시작했는지(QUESTION, D-28). 위치만 주는 응답에도 남긴다 — 지도가 '?'를 그려야 한다. */
        FlareKind kind,
        /** 질문이 플레어로 바뀐 시각. null이고 kind가 QUESTION이면 아직 답을 기다리는 질문이다. */
        Instant promotedAt,
        /** 질문을 플레어로 바꾼 답변의 ID. 본문(content)이 그 답변이다. */
        Long answerMessageId,
        /** 질문자가 마지막으로 본 메시지 ID. 이보다 작거나 같은 답변은 "질문자 확인함"이다. */
        Long askerSeenMessageId,
        /** 질문자가 "더 궁금해요"를 눌렀는지. */
        boolean askerWantsMore
) {
    /** 실시간 전파처럼 "누가 보는지" 알 수 없는 자리에서 쓴다. */
    public static FlareResponse from(Flare flare) {
        return from(flare, null);
    }

    /** @param mine 보고 있는 사용자가 남긴 사실 확인. 없거나 모르면 null */
    public static FlareResponse from(Flare flare, ConfirmationKind mine) {
        return new FlareResponse(
                flare.getId(),
                flare.getTitle(),
                flare.getContent(),
                flare.getCategory(),
                flare.getStatus(),
                flare.getLatitude(),
                flare.getLongitude(),
                flare.getAuthor().getId(),
                flare.getAuthor().getNickname(),
                flare.getCreatedAt(),
                flare.getUpdatedAt(),
                flare.getExpiresAt(),
                flare.getConfirmCount(),
                flare.getEndedCount(),
                flare.getDisputedCount(),
                mine == ConfirmationKind.SEEN,
                mine,
                flare.getCountryCode(),
                false,
                flare.getOrigin(),
                flare.isChatOpen(),
                flare.acceptsConfirmations(),
                flare.getKind(),
                flare.getPromotedAt(),
                flare.getAnswerMessageId(),
                flare.getAskerSeenMessageId(),
                flare.isAskerWantsMore()
        );
    }

    /**
     * 위치와 존재만 남긴다. 만료 시각은 남긴다 — 화면이 수명이 다한 플레어를 스스로 걷어내는 데 필요하다.
     * 생성 시각도 지운다. 최신순 정렬로 대략의 등록 시각은 드러나지만, 정확한 시각까지 줄 이유는 없다.
     */
    public FlareResponse toRestricted() {
        return new FlareResponse(id, null, null, null, status, latitude, longitude, null, null,
                null, null, expiresAt, 0, 0, 0, false, null, countryCode, true, null, false, false,
                kind, promotedAt, null, null, false);
    }
}
