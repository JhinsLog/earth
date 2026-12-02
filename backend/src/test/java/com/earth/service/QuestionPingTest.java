package com.earth.service;

import com.earth.domain.chat.ChatMessageHelpfulRepository;
import com.earth.domain.chat.ChatMessageRepository;
import com.earth.domain.flare.ConfirmationKind;
import com.earth.domain.flare.FlareCategory;
import com.earth.domain.flare.FlareConfirmationRepository;
import com.earth.domain.flare.FlareKind;
import com.earth.domain.flare.FlareRepository;
import com.earth.domain.user.AuthProvider;
import com.earth.domain.user.User;
import com.earth.domain.user.UserRepository;
import com.earth.dto.ChatMessageResponse;
import com.earth.dto.FlareResponse;
import com.earth.dto.FlareUpdateRequest;
import com.earth.dto.QuestionCreateRequest;
import com.earth.exception.EarthApiException;
import com.earth.exception.ErrorCode;
import com.earth.exp.ExpLedgerRepository;
import com.earth.exp.ExpSettlementService;
import com.earth.support.IntegrationTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 질문 핑(D-28): 질문 → 답변 → "도움이 됐어요"로 플레어 승급, 질문자의 "아니에요"(접기), "질문자 확인함"·"더 궁금해요"를 실제 DB로 본다.
 * 승급 기준(earth.question.promote-helpful-count)은 기본값 3이다.
 */
class QuestionPingTest extends IntegrationTest {

    @Autowired private FlareService flareService;
    @Autowired private QuestionService questionService;
    @Autowired private ChatService chatService;
    @Autowired private ExpSettlementService settlementService;
    @Autowired private UserRepository userRepository;
    @Autowired private FlareRepository flareRepository;
    @Autowired private FlareConfirmationRepository confirmationRepository;
    @Autowired private ChatMessageRepository messageRepository;
    @Autowired private ChatMessageHelpfulRepository helpfulRepository;
    @Autowired private ExpLedgerRepository ledgerRepository;
    @Autowired private JdbcTemplate jdbc;

    @AfterEach
    void tearDown() {
        helpfulRepository.deleteAll();
        messageRepository.deleteAll();
        confirmationRepository.deleteAll();
        ledgerRepository.deleteAll();
        flareRepository.deleteAll();
        userRepository.deleteAll();
    }

    @Test
    @DisplayName("질문 핑은 '?'로 열리고 대화는 받지만 사실 확인은 받지 않는다. 분류를 고르지 않으면 기타다")
    void questionOpens() {
        User asker = newUser("asker");
        FlareResponse question = ask(asker);

        assertThat(question.kind()).isEqualTo(FlareKind.QUESTION);
        assertThat(question.promotedAt()).isNull();
        assertThat(question.category()).isEqualTo(FlareCategory.ETC);
        assertThat(question.chatOpen()).isTrue();
        assertThat(question.confirmationsOpen()).as("확인할 사실이 아직 없다").isFalse();
        assertThat(question.toRestricted().kind()).as("위치만 받는 사람도 '?'를 그릴 수 있어야 한다")
                .isEqualTo(FlareKind.QUESTION);
        assertThatThrownBy(() -> flareService.confirm(newUser("viewer"), question.id(), ConfirmationKind.SEEN))
                .extracting(e -> ((EarthApiException) e).getErrorCode())
                .isEqualTo(ErrorCode.CONFIRMATION_CLOSED);
    }

    @Test
    @DisplayName("질문자가 답변에 '도움이 됐어요'를 누르면 그 답변이 본문인 플레어가 되고 사실 확인이 열린다")
    void askerAcceptPromotes() {
        User asker = newUser("asker");
        long flareId = ask(asker).id();
        questionService.setWantsMore(asker, flareId, true);
        long answerId = answer(newUser("answerer"), flareId, "역 앞 상가 화재입니다. 연기만 보여요");

        ChatMessageResponse marked = questionService.markHelpful(asker, flareId, answerId);
        assertThat(marked.helpfulByMe()).isTrue();

        FlareResponse flare = flareService.findById(asker, null, flareId);
        assertThat(flare.promotedAt()).isNotNull();
        assertThat(flare.answerMessageId()).isEqualTo(answerId);
        assertThat(flare.content()).isEqualTo("역 앞 상가 화재입니다. 연기만 보여요");
        assertThat(flare.confirmationsOpen()).isTrue();
        assertThat(flare.askerWantsMore()).as("답을 얻었으니 '더 궁금해요'는 내려간다").isFalse();
    }

    @Test
    @DisplayName("다른 사람 3명이 동시에 눌러도 승급은 한 번이고 수는 정확하다")
    void othersPromoteOnceUnderConcurrency() throws Exception {
        User asker = newUser("asker");
        long flareId = ask(asker).id();
        long first = answer(newUser("first"), flareId, "첫 번째 답변");
        long second = answer(newUser("second"), flareId, "두 번째 답변");
        List<User> voters = new ArrayList<>();
        for (int i = 0; i < 6; i++) voters.add(newUser("voter" + i));

        // 앞의 셋은 첫 번째 답변, 뒤의 셋은 두 번째 답변에 같은 순간 누른다. 둘 다 기준에 닿지만 승급은 먼저 닿은 하나뿐이다.
        ExecutorService pool = Executors.newFixedThreadPool(voters.size());
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger failures = new AtomicInteger();
        for (int i = 0; i < voters.size(); i++) {
            User voter = voters.get(i);
            long target = i < 3 ? first : second;
            pool.submit(() -> {
                start.await();
                try {
                    questionService.markHelpful(voter, flareId, target);
                } catch (Exception e) {
                    failures.incrementAndGet();
                }
                return null;
            });
        }
        start.countDown();
        pool.shutdown();
        assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();

        assertThat(failures.get()).isZero();
        assertThat(messageRepository.findById(first).orElseThrow().getHelpfulCount()).isEqualTo(3);
        assertThat(messageRepository.findById(second).orElseThrow().getHelpfulCount()).isEqualTo(3);
        FlareResponse flare = flareService.findById(asker, null, flareId);
        assertThat(flare.promotedAt()).isNotNull();
        assertThat(flare.answerMessageId()).as("승급은 하나의 답변으로만").isIn(first, second);
        assertThat(flare.content()).isEqualTo(flare.answerMessageId() == first ? "첫 번째 답변" : "두 번째 답변");
    }

    @Test
    @DisplayName("질문자가 접은 답변은 질문자도 다른 사람도 플레어로 올리지 못하고, 수는 센다")
    void foldedAnswerNeverPromotes() {
        User asker = newUser("asker");
        long flareId = ask(asker).id();
        long answerId = answer(newUser("answerer"), flareId, "아무 일도 없어요 ㅋㅋ");

        ChatMessageResponse folded = questionService.fold(asker, flareId, answerId, true);
        assertThat(folded.folded()).isTrue();
        for (int i = 0; i < 3; i++) questionService.markHelpful(newUser("v" + i), flareId, answerId);

        assertThat(flareService.findById(asker, null, flareId).promotedAt()).isNull();
        assertThat(messageRepository.findById(answerId).orElseThrow().getHelpfulCount()).isEqualTo(3);

        // 다시 펼치면 질문자의 채택은 통한다.
        questionService.fold(asker, flareId, answerId, false);
        questionService.markHelpful(asker, flareId, answerId);
        assertThat(flareService.findById(asker, null, flareId).promotedAt()).isNotNull();
        assertThatThrownBy(() -> questionService.fold(asker, flareId, answerId, true))
                .extracting(e -> ((EarthApiException) e).getErrorCode())
                .isEqualTo(ErrorCode.CANNOT_FOLD_ACCEPTED_ANSWER);
    }

    @Test
    @DisplayName("자기 답변, 질문자의 덧붙임, 같은 답변 두 번은 거절하고, 접기는 질문자만 한다")
    void rejectsInvalidMarks() {
        User asker = newUser("asker");
        User answerer = newUser("answerer");
        long flareId = ask(asker).id();
        long answerId = answer(answerer, flareId, "답변");
        long askerNote = answer(asker, flareId, "소방차가 다섯 대 넘게 지나갔어요");
        User other = newUser("other");

        assertCode(() -> questionService.markHelpful(answerer, flareId, answerId), ErrorCode.CANNOT_MARK_OWN_ANSWER);
        assertCode(() -> questionService.markHelpful(other, flareId, askerNote), ErrorCode.NOT_AN_ANSWER);
        questionService.markHelpful(other, flareId, answerId);
        assertCode(() -> questionService.markHelpful(other, flareId, answerId), ErrorCode.ALREADY_MARKED_HELPFUL);
        assertCode(() -> questionService.fold(other, flareId, answerId, true), ErrorCode.FORBIDDEN);

        ChatMessageResponse withdrawn = questionService.withdrawHelpful(other, flareId, answerId);
        assertThat(withdrawn.helpfulCount()).isZero();
        assertThat(withdrawn.helpfulByMe()).isFalse();
    }

    @Test
    @DisplayName("'질문자 확인함'은 앞으로만 가고 질문자만 바꾸며, '더 궁금해요'는 지금까지의 답을 읽은 것으로 본다")
    void seenAndWantsMore() {
        User asker = newUser("asker");
        long flareId = ask(asker).id();
        long a1 = answer(newUser("a1"), flareId, "첫 답");
        long a2 = answer(newUser("a2"), flareId, "둘째 답");

        questionService.markSeen(newUser("stranger"), flareId, a2);
        assertThat(flareService.findById(asker, null, flareId).askerSeenMessageId()).as("질문자가 아니면 무시").isNull();

        questionService.markSeen(asker, flareId, a2);
        questionService.markSeen(asker, flareId, a1);
        assertThat(flareService.findById(asker, null, flareId).askerSeenMessageId()).as("되돌아가지 않는다").isEqualTo(a2);

        long a3 = answer(newUser("a3"), flareId, "셋째 답");
        FlareResponse more = questionService.setWantsMore(asker, flareId, true);
        assertThat(more.askerWantsMore()).isTrue();
        assertThat(more.askerSeenMessageId()).isEqualTo(a3);
    }

    @Test
    @DisplayName("질문은 고칠 수 없다 — 본문은 인정받은 답변이 들어갈 자리다")
    void questionNotEditable() {
        User asker = newUser("asker");
        long flareId = ask(asker).id();
        assertCode(() -> flareService.update(asker, flareId,
                new FlareUpdateRequest("바꾼 질문", "바꾼 본문", FlareCategory.FIRE)), ErrorCode.QUESTION_NOT_EDITABLE);
    }

    @Test
    @DisplayName("질문에서 시작한 플레어의 경험치는 인정받은 답변을 쓴 사람이 받는다")
    void settlementCreditsAnswerer() {
        User asker = newUser("asker");
        User answerer = newUser("answerer");
        long flareId = ask(asker).id();
        long answerId = answer(answerer, flareId, "역 앞 상가 화재입니다");
        questionService.markHelpful(asker, flareId, answerId);
        for (int i = 0; i < 4; i++) flareService.confirm(newUser("s" + i), flareId, ConfirmationKind.SEEN);
        jdbc.update("update flares set expires_at = now() - interval '1 minute' where id = ?", flareId);

        ExpSettlementService.Settlement settlement = settlementService.settle(flareId).orElseThrow();

        assertThat(settlement.userId()).isEqualTo(answerer.getId());
        assertThat(settlement.delta()).isPositive();
        assertThat(userRepository.findById(asker.getId()).orElseThrow().getExp()).isZero();
    }

    private FlareResponse ask(User asker) {
        return flareService.createQuestion(asker,
                new QuestionCreateRequest("소방차가 많이 지나가는데 무슨 일 있나요?", null, 37.4979, 127.0276));
    }

    private long answer(User user, long flareId, String content) {
        return chatService.postMessage(flareId, user, content).id();
    }

    private User newUser(String key) {
        return userRepository.save(new User(AuthProvider.GOOGLE, key, key));
    }

    private static void assertCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, ErrorCode code) {
        assertThatThrownBy(call).isInstanceOf(EarthApiException.class)
                .extracting(e -> ((EarthApiException) e).getErrorCode())
                .isEqualTo(code);
    }
}
