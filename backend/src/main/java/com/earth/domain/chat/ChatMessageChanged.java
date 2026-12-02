package com.earth.domain.chat;

import com.earth.dto.ChatMessageResponse;

/**
 * 이미 있던 메시지가 바뀌었음(도움이 됐어요 수, 접힘)을 알리는 도메인 이벤트(D-28). {@link ChatMessagePosted}와 같은 채널로,
 * 같은 이유(커밋된 뒤에만 전파)로 나간다. 화면은 메시지 ID로 기존 것을 바꿔 끼운다.
 */
public record ChatMessageChanged(Long flareId, ChatMessageResponse snapshot) {
}
