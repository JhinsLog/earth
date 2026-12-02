package com.earth.domain.chat;

import com.earth.domain.user.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ChatMessageHelpfulRepository extends JpaRepository<ChatMessageHelpful, Long> {

    Optional<ChatMessageHelpful> findByMessageAndUser(ChatMessage message, User user);

    /** 대화 목록에서 "내가 누른 답변"을 한 번에 가져온다. 메시지마다 물으면 최대 100번 나간다. */
    @Query("select h.message.id from ChatMessageHelpful h where h.user = :user and h.message.id in :messageIds")
    List<Long> findMessageIdsByUserAndMessageIdIn(@Param("user") User user,
                                                  @Param("messageIds") Collection<Long> messageIds);
}
