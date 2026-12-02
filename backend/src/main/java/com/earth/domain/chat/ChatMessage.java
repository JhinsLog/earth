package com.earth.domain.chat;

import com.earth.domain.flare.Flare;
import com.earth.domain.user.User;
import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;

@Entity
@Table(name = "chat_messages")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ChatMessage {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "flare_id", nullable = false)
    private Flare flare;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Column(nullable = false, length = 500)
    private String content;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    /** 질문 핑의 답변이 받은 "도움이 됐어요" 수(V18). 플레어 행 잠금 안에서만 바꾼다. */
    @Column(name = "helpful_count", nullable = false)
    private int helpfulCount = 0;

    /** 질문자가 "아니에요"로 접은 시각(V18). 지우지 않는다 — 다른 사람은 펼쳐 볼 수 있다. */
    @Column(name = "folded_at")
    private Instant foldedAt;

    public ChatMessage(Flare flare, User user, String content) {
        this.flare = flare;
        this.user = user;
        this.content = content;
    }

    /** @return 센 뒤의 수 */
    public int addHelpful() {
        return ++helpfulCount;
    }

    public void removeHelpful() {
        this.helpfulCount = Math.max(0, helpfulCount - 1);
    }

    public void fold(Instant now) {
        this.foldedAt = now;
    }

    public void unfold() {
        this.foldedAt = null;
    }

    public boolean isFolded() {
        return foldedAt != null;
    }

    @PrePersist
    void onCreate() {
        this.createdAt = Instant.now();
    }
}
