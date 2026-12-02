package com.earth.domain.chat;

import com.earth.domain.flare.Flare;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface ChatMessageRepository extends JpaRepository<ChatMessage, Long> {
    List<ChatMessage> findTop100ByFlareOrderByCreatedAtDesc(Flare flare);

    /** 이 대화의 마지막 메시지 ID. 질문자가 "더 궁금해요"를 누르면 지금까지의 답을 모두 읽은 것으로 본다. */
    @Query("select max(m.id) from ChatMessage m where m.flare = :flare")
    Long findLastIdByFlare(@Param("flare") Flare flare);
}
