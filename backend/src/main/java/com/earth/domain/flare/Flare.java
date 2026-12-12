package com.earth.domain.flare;

import com.earth.domain.user.User;
import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * 사용자나 공공데이터가 라스 위에 남기는 플레어.
 *
 * <p>생성 후 TTL이 지나면 자동으로 사라진다. 만료 시각을 컬럼으로 들고 있어 조회 시점에
 * 바로 걸러지므로, 스케줄러 주기와 무관하게 정확한 시각에 사라진다.
 */
@Entity
@Table(name = "flares")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Flare {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "author_id", nullable = false)
    private User author;

    @Column(nullable = false, length = 80)
    private String title;

    @Column(length = 1000)
    private String content;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private FlareCategory category;

    @Column(nullable = false)
    private double latitude;

    @Column(nullable = false)
    private double longitude;

    /**
     * 이 플레어가 속한 국가(ISO 3166-1 alpha-2). 등록할 때 한 번 판정해 저장한다. 공해 등은 null.
     * 비로그인 사용자는 자기 접속 국가와 같은 플레어만 상세를 볼 수 있다.
     */
    @Column(name = "country_code", length = 2)
    private String countryCode;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private FlareStatus status = FlareStatus.ACTIVE;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at")
    private Instant updatedAt;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    /**
     * 이 플레어를 "나도 봤다"고 확인한 사람 수.
     *
     * <p>flare_confirmations를 매번 세지 않도록 비정규화해 둔 값이다. 라스는 플레어를 최대
     * 500개까지 한 번에 그리므로 목록 조회에서 플레어당 집계 쿼리가 나가면 안 된다.
     */
    @Column(name = "confirm_count", nullable = false)
    private int confirmCount = 0;

    /** "끝났어요"를 누른 사람 수(V13). confirmCount처럼 비정규화한 값이다. */
    @Column(name = "ended_count", nullable = false)
    private int endedCount = 0;

    /** "사실과 달라요"를 누른 사람 수(V13). */
    @Column(name = "disputed_count", nullable = false)
    private int disputedCount = 0;

    /** 작성자 경험치를 정산한 시각(V14, D-21). null이면 아직이다. 플레어 행 잠금 안에서 확인·기록해 한 번만 정산한다. */
    @Column(name = "settled_at")
    private Instant settledAt;

    /** 아직 처리되지 않은 신고 수(V16). 운영자가 복구하면 0으로 돌아간다. 행 잠금 안에서만 바꾼다. */
    @Column(name = "report_count", nullable = false)
    private int reportCount = 0;

    /** 임시 비공개된 시각(V16). HIDDEN일 때만 값이 있다. */
    @Column(name = "hidden_at")
    private Instant hiddenAt;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private FlareOrigin origin = FlareOrigin.USER;

    /** 외부 데이터의 출처(예: SEOUL_TOPIS). 사용자 플레어는 null. */
    @Column(length = 30)
    private String source;

    /** 출처에서의 고유 ID. (source, externalId)는 유니크다(V8). */
    @Column(name = "external_id", length = 64)
    private String externalId;

    /** 정보 플레어인지 질문 핑에서 시작했는지(V18, D-28). */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private FlareKind kind = FlareKind.FLARE;

    /** 질문이 플레어로 바뀐 시각. null이면 아직 답을 기다리는 질문이다(정보 플레어는 늘 null). */
    @Column(name = "promoted_at")
    private Instant promotedAt;

    /** 질문을 플레어로 바꾼 답변의 ID. 그 답변의 작성자가 이 플레어의 경험치를 받는다. */
    @Column(name = "answer_message_id")
    private Long answerMessageId;

    /** 질문자가 마지막으로 본 메시지 ID. 다른 답변자에게 "질문자 확인 전/확인함"을 보여 준다. 시각은 남기지 않는다. */
    @Column(name = "asker_seen_message_id")
    private Long askerSeenMessageId;

    /** 질문자가 "더 궁금해요"를 눌렀는지. 읽고도 채택하지 않은 이유가 "부족해서"임을 다른 답변자에게 알린다. */
    @Column(name = "asker_wants_more", nullable = false)
    private boolean askerWantsMore = false;

    public Flare(User author, String title, String content, FlareCategory category,
                 double latitude, double longitude, String countryCode, Duration ttl) {
        this.author = author;
        this.title = title;
        this.content = content;
        this.category = category;
        this.latitude = latitude;
        this.longitude = longitude;
        this.countryCode = countryCode;
        this.createdAt = Instant.now();
        this.expiresAt = this.createdAt.plus(ttl);
    }

    /**
     * 외부 데이터로 만든 플레어. 수명은 출처가 알려 준 종료 예정 시각이고, 이후 동기화가 갱신하거나 끝낸다.
     */
    public static Flare external(User systemAuthor, FlareOrigin origin, String source, String externalId, String title,
                                 String content, FlareCategory category, double latitude, double longitude,
                                 String countryCode, Instant expiresAt) {
        if (origin == FlareOrigin.USER) {
            throw new IllegalArgumentException("외부 플레어의 주체는 공공 정보나 공식 안내다: " + source);
        }
        Flare flare = new Flare(systemAuthor, title, content, category, latitude, longitude, countryCode, Duration.ZERO);
        flare.origin = origin;
        flare.source = source;
        flare.externalId = externalId;
        flare.expiresAt = expiresAt;
        return flare;
    }

    /**
     * 출처의 최신 내용으로 맞춘다. 끝났던 플레어가 목록에 다시 나타나면 되살린다(출처가 잠깐 목록에서 뺐다가 다시 준 경우).
     *
     * @return 화면에 보이는 내용이 바뀌었으면 true. 바뀐 것만 전파한다.
     */
    public boolean syncExternal(String title, String content, FlareCategory category,
                                double latitude, double longitude, Instant expiresAt) {
        boolean changed = !this.title.equals(title) || !Objects.equals(this.content, content)
                || this.category != category || this.latitude != latitude || this.longitude != longitude
                || !this.expiresAt.equals(expiresAt) || this.status != FlareStatus.ACTIVE;
        if (!changed) {
            return false;
        }
        this.title = title;
        this.content = content;
        this.category = category;
        this.latitude = latitude;
        this.longitude = longitude;
        this.expiresAt = expiresAt;
        this.status = FlareStatus.ACTIVE;
        this.updatedAt = Instant.now();
        return true;
    }

    /** 출처 목록에서 빠졌다 — 현실의 상황이 끝났다. */
    public void markEndedAtSource() {
        this.status = FlareStatus.EXPIRED;
        this.expiresAt = Instant.now();
        this.updatedAt = this.expiresAt;
    }

    /**
     * 질문 핑. 분류는 질문자가 고르지 않으면 기타다 — 무슨 일인지 몰라서 묻는 것이라 분류를 강요하지 않는다.
     * 본문은 비워 둔다. 플레어로 바뀌면 인정받은 답변이 본문이 된다({@link #promote}).
     */
    public static Flare question(User asker, String question, FlareCategory category,
                                 double latitude, double longitude, String countryCode, Duration ttl) {
        Flare flare = new Flare(asker, question, null, category, latitude, longitude, countryCode, ttl);
        flare.kind = FlareKind.QUESTION;
        return flare;
    }

    /** 아직 답을 기다리는 질문인지. */
    public boolean isOpenQuestion() {
        return kind == FlareKind.QUESTION && promotedAt == null;
    }

    public boolean isQuestion() {
        return kind == FlareKind.QUESTION;
    }

    public boolean isPromoted() {
        return promotedAt != null;
    }

    /**
     * 답변이 인정받아 질문이 플레어로 바뀐다. 한 번만 일어난다 — 호출한 쪽이 플레어 행 잠금 안에서 {@link #isOpenQuestion}을 확인한다.
     *
     * <p>본문에는 그 답변을 옮긴다. 지도와 상세 화면이 대화를 열지 않고도 "무슨 일인지"를 보여 줄 수 있다.
     * 수명은 이때부터 기본 수명을 다시 준다. 질문으로 기다린 시간 때문에 막 빛나기 시작한 플레어가 곧바로 꺼지면 안 된다.
     * 다만 생성 시각 기준 상한은 그대로다(공감 연장과 같은 이유, {@link #applyConfirmation}).
     */
    public void promote(Long answerMessageId, String answer, Instant now, Duration ttl, Duration maxLifetime) {
        this.promotedAt = now;
        this.answerMessageId = answerMessageId;
        this.content = answer;
        this.askerWantsMore = false;
        Instant renewed = now.plus(ttl);
        Instant hardLimit = this.createdAt.plus(maxLifetime);
        if (renewed.isAfter(this.expiresAt)) {
            this.expiresAt = renewed.isAfter(hardLimit) ? hardLimit : renewed;
        }
        this.updatedAt = now;
    }

    /**
     * 질문자가 여기까지 읽었다. 앞으로만 간다 — 늦게 도착한 요청이 "확인함"을 되돌리지 않게.
     *
     * @return 바뀌었으면 true. 바뀐 것만 전파한다.
     */
    public boolean markAskerSeen(Long messageId) {
        if (messageId == null || (askerSeenMessageId != null && messageId <= askerSeenMessageId)) {
            return false;
        }
        this.askerSeenMessageId = messageId;
        return true;
    }

    public void setAskerWantsMore(boolean wantsMore) {
        this.askerWantsMore = wantsMore;
    }

    public boolean isExternal() {
        return origin != FlareOrigin.USER;
    }

    /**
     * 채팅방을 여는지. 공식 안내 플레어(스키장 개장 등)는 닫는다.
     *
     * <p>공식 안내를 옮겨 둔 정보라 그 자리에서 나눌 이야기가 없고, 열어 두면 리조트 홍보·후기·광고성 글이 쌓이기 쉽다.
     * 사용자가 직접 남긴 레저·행사·축제 플레어와 공공 정보(교통 돌발 등)는 그대로 연다(그 자리의 상황을 나누는 것이 플레어의 목적).
     *
     * <p>분류(category)가 아니라 주체(origin)로 정한다(D-22). 예전에는 "외부 + LEISURE"로 추측했는데, 공공 정보에 레저 분류가
     * 오거나 공식 안내 출처가 다른 분류를 쓰면 엉뚱하게 열리고 닫혔다.
     */
    public boolean isChatOpen() {
        return !isOfficialNotice();
    }

    /**
     * 사실 확인(나도 봤어요·끝났어요·사실과 달라요)을 받는지. 공식 안내를 옮긴 플레어는 받지 않는다 — 리조트가 공지한
     * 개장일을 사용자가 "봤다"거나 "끝났다"고 확인할 수 없다.
     */
    public boolean acceptsConfirmations() {
        // 답을 기다리는 질문에는 확인할 사실이 아직 없다. 플레어로 바뀐 뒤부터 받는다(D-28).
        return !isOfficialNotice() && !isOpenQuestion();
    }

    /** 공식 안내 플레어. 운영 주체의 공지를 옮긴 것이다(스키장 개장 등). */
    private boolean isOfficialNotice() {
        return origin == FlareOrigin.NOTICE;
    }

    @PrePersist
    void onCreate() {
        if (this.createdAt == null) {
            this.createdAt = Instant.now();
        }
    }

    /** 수정해도 만료 시각은 연장하지 않는다. 수정으로 플레어를 무한히 유지할 수 없도록. */
    public void update(String title, String content, FlareCategory category) {
        this.title = title;
        this.content = content;
        this.category = category;
        this.updatedAt = Instant.now();
    }

    public void markDeleted() {
        this.status = FlareStatus.DELETED;
        this.updatedAt = Instant.now();
    }

    /** 신고 하나를 센다. @return 센 뒤의 신고 수 */
    public int addReport() {
        return ++reportCount;
    }

    /** 임시 비공개. 작성자 말고는 보이지 않고, 채팅·사실 확인·신고를 더 받지 않는다(모두 보이는 플레어에만). */
    public void hide(Instant now) {
        this.status = FlareStatus.HIDDEN;
        this.hiddenAt = now;
        this.updatedAt = now;
    }

    /**
     * 운영자가 문제없다고 본 플레어를 되돌린다. 가려진 동안 수명이 지났으면 EXPIRED로 돌아간다(정산은 그때 일어난다).
     * 처리된 신고 수는 0으로 — 이후 다른 사람의 신고가 다시 쌓이면 다시 가려진다. 이미 신고한 사람은 유니크 제약으로 다시 못 한다.
     */
    public void restore(Instant now) {
        this.status = expiresAt.isAfter(now) ? FlareStatus.ACTIVE : FlareStatus.EXPIRED;
        this.hiddenAt = null;
        this.reportCount = 0;
        this.updatedAt = now;
    }

    /** 운영자 삭제. */
    public void remove(Instant now) {
        this.status = FlareStatus.REMOVED;
        this.hiddenAt = null;
        this.updatedAt = now;
    }

    public boolean isHidden() {
        return status == FlareStatus.HIDDEN;
    }

    public boolean isSettled() {
        return settledAt != null;
    }

    public void markSettled(Instant at) {
        this.settledAt = at;
    }

    public void markExpired() {
        this.status = FlareStatus.EXPIRED;
        this.updatedAt = Instant.now();
    }

    /**
     * 공감 하나를 반영해 수명을 늘린다.
     *
     * <p>실제로 여러 사람이 목격한 사건은 계속 남고, 아무도 확인하지 않은 플레어는 원래 수명이
     * 지나면 사라진다. 가짜를 차단하는 대신 스스로 소멸하게 두는 방식이라 오판으로 정직한
     * 사용자를 벌하지 않는다.
     *
     * <p>연장은 현재 만료 시각이 아니라 <b>생성 시각</b>을 기준으로 상한을 건다. 만료 시각에
     * 계속 더하면 공감이 꾸준히 들어오는 플레어가 영원히 남을 수 있기 때문이다.
     */
    /**
     * @return 이 공감이 <b>실제로</b> 늘려준 시간. 상한에 걸리면 요청한 연장보다 짧거나 0이다.
     *         취소할 때 정확히 이만큼만 되돌리기 위해 호출한 쪽이 기록해 둔다.
     */
    public Duration applyConfirmation(Duration extension, Duration maxLifetime) {
        this.confirmCount++;
        Instant before = this.expiresAt;
        Instant extended = before.plus(extension);
        Instant hardLimit = this.createdAt.plus(maxLifetime);
        this.expiresAt = extended.isAfter(hardLimit) ? hardLimit : extended;
        return Duration.between(before, this.expiresAt);
    }

    /**
     * 공감을 취소한다. 그 공감이 실제로 늘려준 만큼만 수명을 되돌린다.
     *
     * <p>되돌리지 않으면 두 가지가 어긋난다. 취소가 기록을 지워 유니크 제약이 다시 통과하므로
     * <b>재공감으로 연장이 또 붙어</b> 한 사람이 혼자 상한까지 밀어올릴 수 있고, 공감이 0인데
     * 기본 수명을 넘겨 살아 있는 플레어가 생긴다. 정확히 되돌리면 한 사람의 순 기여가 구조적으로
     * 1회분을 넘지 못한다(+5분 -5분 +5분 … = 최대 +5분).
     *
     * <p>차감 결과가 이미 지난 시각이면 플레어는 그 순간 사라진다. 의도한 동작이다 — 그 공감이
     * 없었다면 애초에 그 시점에 사라졌을 플레어이고, 자기가 준 만큼만 회수하므로 원래 상태보다
     * 나쁘게 만들 수는 없다.
     */
    public void withdrawConfirmation(Duration granted) {
        if (this.confirmCount > 0) {
            this.confirmCount--;
        }
        this.expiresAt = this.expiresAt.minus(granted);
    }

    /**
     * 사실 확인 하나를 더한다. "나도 봤어요"만 수명을 늘리고({@link #applyConfirmation}), 나머지는 수만 올린다.
     *
     * @return 실제로 늘어난 수명. SEEN이 아니면 0
     */
    public Duration addConfirmation(ConfirmationKind kind, Duration extension, Duration maxLifetime) {
        return switch (kind) {
            case SEEN -> applyConfirmation(extension, maxLifetime);
            case ENDED -> {
                this.endedCount++;
                yield Duration.ZERO;
            }
            case DISPUTED -> {
                this.disputedCount++;
                yield Duration.ZERO;
            }
        };
    }

    /** 사실 확인 하나를 뺀다. "나도 봤어요"면 그것이 늘려준 수명도 정확히 되돌린다({@link #withdrawConfirmation}). */
    public void removeConfirmation(ConfirmationKind kind, Duration granted) {
        switch (kind) {
            case SEEN -> withdrawConfirmation(granted);
            case ENDED -> this.endedCount = Math.max(0, this.endedCount - 1);
            case DISPUTED -> this.disputedCount = Math.max(0, this.disputedCount - 1);
        }
    }

    public boolean isAuthor(User user) {
        return user != null && this.author.getId().equals(user.getId());
    }

    /** 라스에 아직 보여야 하는지. 상태와 만료 시각을 함께 본다. */
    public boolean isVisible() {
        return status.isVisible() && expiresAt.isAfter(Instant.now());
    }
}
