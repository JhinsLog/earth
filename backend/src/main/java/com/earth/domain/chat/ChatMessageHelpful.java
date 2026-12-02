package com.earth.domain.chat;

import com.earth.domain.user.User;
import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;

/** 질문 핑 답변에 누른 "도움이 됐어요"(V18, D-28). 사실을 보증한다는 뜻이 아니다 — 사실 확인은 플레어로 바뀐 뒤 따로 받는다. */
@Entity
@Table(name = "chat_message_helpfuls")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ChatMessageHelpful {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "message_id", nullable = false)
    private ChatMessage message;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    public ChatMessageHelpful(ChatMessage message, User user) {
        this.message = message;
        this.user = user;
    }

    @PrePersist
    void onCreate() {
        this.createdAt = Instant.now();
    }
}
