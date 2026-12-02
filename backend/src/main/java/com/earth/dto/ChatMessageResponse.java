package com.earth.dto;

import com.earth.domain.chat.ChatMessage;

import java.time.Instant;

/**
 * @param helpfulCount 질문 핑 답변의 "도움이 됐어요" 수(D-28). 질문이 아닌 대화에서는 늘 0이다.
 * @param folded       질문자가 "아니에요"로 접었는지. 화면은 줄을 긋고 접어 두되 펼쳐 볼 수 있게 한다.
 * @param helpfulByMe  지금 보는 사람이 "도움이 됐어요"를 눌렀는지. 전파(실시간)에서는 받는 사람마다 달라 늘 false이고,
 *                     화면은 이전 값을 지킨다(FlareResponse.myConfirmation과 같은 방식).
 */
public record ChatMessageResponse(
        Long id, Long flareId, Long userId, String nickname, String content, Instant createdAt,
        int helpfulCount, boolean folded, boolean helpfulByMe
) {
    public static ChatMessageResponse from(ChatMessage chatMessage) {
        return from(chatMessage, false);
    }

    public static ChatMessageResponse from(ChatMessage chatMessage, boolean helpfulByMe) {
        return new ChatMessageResponse(
                chatMessage.getId(), chatMessage.getFlare().getId(),
                chatMessage.getUser().getId(), chatMessage.getUser().getNickname(),
                chatMessage.getContent(), chatMessage.getCreatedAt(),
                chatMessage.getHelpfulCount(), chatMessage.isFolded(), helpfulByMe);
    }
}
