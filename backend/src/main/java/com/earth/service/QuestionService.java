package com.earth.service;

import com.earth.config.FlareProperties;
import com.earth.config.QuestionProperties;
import com.earth.domain.chat.ChatMessage;
import com.earth.domain.chat.ChatMessageChanged;
import com.earth.domain.chat.ChatMessageHelpful;
import com.earth.domain.chat.ChatMessageHelpfulRepository;
import com.earth.domain.chat.ChatMessageRepository;
import com.earth.domain.flare.Flare;
import com.earth.domain.flare.FlareChanged;
import com.earth.domain.user.User;
import com.earth.dto.ChatMessageResponse;
import com.earth.dto.FlareResponse;
import com.earth.exception.EarthApiException;
import com.earth.exception.ErrorCode;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;

/**
 * 질문 핑의 답변 처리(D-28): "도움이 됐어요", 질문자의 "아니에요"(접기), "질문자 확인함", "더 궁금해요".
 *
 * <p><b>승급.</b> 질문자가 답변에 "도움이 됐어요"를 누르면 그 답변으로 바로, 질문자가 아닌 사람들의 "도움이 됐어요"가
 * {@code promoteHelpfulCount}만큼 쌓여도 그 답변으로 질문이 플레어가 된다. 버튼의 뜻은 "도움이 됐다"이지 "사실이다"가 아니다 —
 * 질문자는 현장에 없다. 사실 확인(봤어요·끝났어요·사실과 달라요)은 플레어로 바뀐 뒤 따로 받는다.
 *
 * <p><b>동시성.</b> 답변에 관한 모든 쓰기는 그 질문의 플레어 행을 잠그고 한다(사실 확인·신고와 같은 잠금, D-4·D-24). 잠그지 않으면
 * 마지막 몇 명이 동시에 눌렀을 때 모두 "아직 2"를 보고 아무도 승급시키지 않거나, 서로 다른 답변 둘이 동시에 승급을 시도해 본문이
 * 뒤에 쓴 쪽으로 덮인다. 잠금 안에서 {@link Flare#isOpenQuestion}을 다시 보므로 승급은 정확히 한 번이다.
 *
 * <p><b>잠금 순서.</b> 플레어 행 하나만 잡는다. 메시지 행은 따로 잠그지 않는다 — 한 대화의 메시지를 바꾸는 곳은 모두 이 플레어 잠금을
 * 거치므로 이미 차례로 들어온다.
 */
@Service
@Transactional(readOnly = true)
public class QuestionService {

    private final FlareService flareService;
    private final ChatMessageRepository messageRepository;
    private final ChatMessageHelpfulRepository helpfulRepository;
    private final QuestionProperties questionProperties;
    private final FlareProperties flareProperties;
    private final ApplicationEventPublisher events;

    public QuestionService(FlareService flareService, ChatMessageRepository messageRepository,
                           ChatMessageHelpfulRepository helpfulRepository, QuestionProperties questionProperties,
                           FlareProperties flareProperties, ApplicationEventPublisher events) {
        this.flareService = flareService;
        this.messageRepository = messageRepository;
        this.helpfulRepository = helpfulRepository;
        this.questionProperties = questionProperties;
        this.flareProperties = flareProperties;
        this.events = events;
    }

    /**
     * "도움이 됐어요". 질문자가 누르면 채택이고, 다른 사람들이 누르면 기준 수에서 승급한다. 접힌 답변은 승급하지 않는다 — 질문자가
     * "아니에요"라고 한 답이 다른 사람의 표로 질문자의 질문을 대신 답하게 되면 안 된다. 다만 수는 센다(질문자와 생각이 다를 수 있다).
     * 플레어로 바뀐 뒤에도 다른 답변에 누를 수 있다. 상황이 바뀌는 현장에서는 늦게 온 답이 더 새 소식이다.
     */
    @Transactional
    public ChatMessageResponse markHelpful(User user, Long flareId, Long messageId) {
        Flare flare = lockQuestion(flareId);
        ChatMessage answer = answerOf(flare, messageId);
        if (answer.getUser().getId().equals(user.getId())) {
            throw new EarthApiException(ErrorCode.CANNOT_MARK_OWN_ANSWER);
        }
        // 잠금 안이라 같은 사람의 동시 요청도 여기서 갈린다. 유니크 제약(V18)이 마지막 방어선이다.
        if (helpfulRepository.findByMessageAndUser(answer, user).isPresent()) {
            throw new EarthApiException(ErrorCode.ALREADY_MARKED_HELPFUL);
        }
        helpfulRepository.save(new ChatMessageHelpful(answer, user));
        int count = answer.addHelpful();

        boolean byAsker = flare.isAuthor(user);
        if (flare.isOpenQuestion() && !answer.isFolded()
                && (byAsker || count >= questionProperties.promoteHelpfulCount())) {
            promote(flare, answer);
        }
        return announce(flare.getId(), answer, true);
    }

    /** "도움이 됐어요" 취소. 이미 일어난 승급은 되돌리지 않는다 — 빛나기 시작한 플레어가 한 사람의 취소로 다시 '?'가 되면 혼란스럽다. */
    @Transactional
    public ChatMessageResponse withdrawHelpful(User user, Long flareId, Long messageId) {
        Flare flare = lockQuestion(flareId);
        ChatMessage answer = answerOf(flare, messageId);
        helpfulRepository.findByMessageAndUser(answer, user).ifPresent(helpful -> {
            helpfulRepository.delete(helpful);
            answer.removeHelpful();
        });
        return announce(flare.getId(), answer, false);
    }

    /**
     * 질문자의 "아니에요". 지우지 않고 접는다 — 질문자가 듣고 싶지 않은 답일 뿐 사실일 수 있고, 한 사람이 남의 글을 지울 수 있으면
     * 그것도 검열 권한이 된다. 실제 삭제는 신고·운영자 조치의 몫이다. 플레어가 된 답변은 접지 않는다(지도에 보이는 본문이다).
     */
    @Transactional
    public ChatMessageResponse fold(User asker, Long flareId, Long messageId, boolean folded) {
        Flare flare = lockQuestion(flareId);
        if (!flare.isAuthor(asker)) {
            throw new EarthApiException(ErrorCode.FORBIDDEN);
        }
        ChatMessage answer = answerOf(flare, messageId);
        if (answer.getId().equals(flare.getAnswerMessageId())) {
            throw new EarthApiException(ErrorCode.CANNOT_FOLD_ACCEPTED_ANSWER);
        }
        if (folded) {
            answer.fold(Instant.now());
        } else {
            answer.unfold();
        }
        boolean mine = helpfulRepository.findByMessageAndUser(answer, asker).isPresent();
        return announce(flare.getId(), answer, mine);
    }

    /**
     * 질문자가 여기까지 읽었다. 다른 답변자는 "질문자 확인 전"인 답이면 기다리고, "확인함"인데 채택되지 않았으면 더 보탤지 고른다.
     * 질문자가 아니면 아무것도 하지 않는다(화면이 누구에게나 부르게 두어도 된다).
     */
    @Transactional
    public void markSeen(User user, Long flareId, Long messageId) {
        Flare flare = lockQuestion(flareId);
        if (!flare.isAuthor(user)) {
            return;
        }
        if (messageId != null) {
            // 다른 대화의 ID를 보내 "확인함"을 앞당기지 못하게 이 대화의 메시지인지 본다.
            answerOrAskerMessageOf(flare, messageId);
        }
        if (flare.markAskerSeen(messageId)) {
            events.publishEvent(FlareChanged.updated(FlareResponse.from(flare)));
        }
    }

    /**
     * 질문자의 "더 궁금해요". 누르면 지금까지의 답을 모두 읽은 것으로 본다 — 읽지 않고 "부족하다"고 할 수는 없다.
     * 답을 기다리는 질문에서만 의미가 있다(승급하면 내려간다).
     */
    @Transactional
    public FlareResponse setWantsMore(User asker, Long flareId, boolean wantsMore) {
        Flare flare = lockQuestion(flareId);
        if (!flare.isAuthor(asker)) {
            throw new EarthApiException(ErrorCode.FORBIDDEN);
        }
        if (!flare.isOpenQuestion()) {
            throw new EarthApiException(ErrorCode.NOT_A_QUESTION);
        }
        flare.setAskerWantsMore(wantsMore);
        if (wantsMore) {
            flare.markAskerSeen(messageRepository.findLastIdByFlare(flare));
        }
        FlareResponse response = FlareResponse.from(flare);
        events.publishEvent(FlareChanged.updated(response));
        return response;
    }

    private void promote(Flare flare, ChatMessage answer) {
        flare.promote(answer.getId(), answer.getContent(), Instant.now(),
                Duration.ofMinutes(flareProperties.ttlMinutes()), Duration.ofHours(flareProperties.maxLifetimeHours()));
        // 지도에서 '?'가 빛나는 플레어로 바뀌는 것이 모두에게 바로 보여야 한다. 커밋된 뒤에 나간다(FlareChanged).
        events.publishEvent(FlareChanged.updated(FlareResponse.from(flare)));
    }

    private ChatMessageResponse announce(Long flareId, ChatMessage answer, boolean helpfulByMe) {
        // 전파용은 helpfulByMe를 담지 않는다 — 받는 사람마다 다르다.
        events.publishEvent(new ChatMessageChanged(flareId, ChatMessageResponse.from(answer)));
        return ChatMessageResponse.from(answer, helpfulByMe);
    }

    private Flare lockQuestion(Long flareId) {
        Flare flare = flareService.getVisibleForUpdateOrThrow(flareId);
        if (!flare.isQuestion()) {
            throw new EarthApiException(ErrorCode.NOT_A_QUESTION);
        }
        return flare;
    }

    /** 이 질문의 대화에 있는, 질문자가 아닌 사람의 메시지. 질문자의 덧붙임(추가 설명)은 답변이 아니다. */
    private ChatMessage answerOf(Flare flare, Long messageId) {
        ChatMessage message = answerOrAskerMessageOf(flare, messageId);
        if (flare.isAuthor(message.getUser())) {
            throw new EarthApiException(ErrorCode.NOT_AN_ANSWER);
        }
        return message;
    }

    private ChatMessage answerOrAskerMessageOf(Flare flare, Long messageId) {
        ChatMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new EarthApiException(ErrorCode.MESSAGE_NOT_FOUND));
        if (!message.getFlare().getId().equals(flare.getId())) {
            throw new EarthApiException(ErrorCode.MESSAGE_NOT_FOUND);
        }
        return message;
    }
}
