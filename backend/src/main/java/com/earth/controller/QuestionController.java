package com.earth.controller;

import com.earth.domain.user.User;
import com.earth.dto.ChatMessageResponse;
import com.earth.dto.FlareResponse;
import com.earth.service.QuestionService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/**
 * 질문 핑의 답변 처리(D-28). 질문 등록은 {@code POST /api/flares/questions}(FlareController)다.
 * 모두 로그인이 필요하다(SecurityConfig: {@code /api/flares/*}/chat/**}와 나머지 {@code /api/**}).
 */
@RestController
@RequestMapping("/api/flares/{flareId}")
public class QuestionController {

    private final QuestionService questionService;

    public QuestionController(QuestionService questionService) {
        this.questionService = questionService;
    }

    /** "도움이 됐어요". 질문자가 누르면 그 답변으로 질문이 플레어가 되고, 다른 사람들이 기준 수만큼 눌러도 된다. */
    @PostMapping("/chat/{messageId}/helpful")
    public ChatMessageResponse markHelpful(@AuthenticationPrincipal User user, @PathVariable Long flareId,
                                           @PathVariable Long messageId) {
        return questionService.markHelpful(user, flareId, messageId);
    }

    @DeleteMapping("/chat/{messageId}/helpful")
    public ChatMessageResponse withdrawHelpful(@AuthenticationPrincipal User user, @PathVariable Long flareId,
                                               @PathVariable Long messageId) {
        return questionService.withdrawHelpful(user, flareId, messageId);
    }

    /** 질문자의 "아니에요" — 답변을 접는다(지우지 않는다). */
    @PostMapping("/chat/{messageId}/fold")
    public ChatMessageResponse fold(@AuthenticationPrincipal User user, @PathVariable Long flareId,
                                    @PathVariable Long messageId) {
        return questionService.fold(user, flareId, messageId, true);
    }

    @DeleteMapping("/chat/{messageId}/fold")
    public ChatMessageResponse unfold(@AuthenticationPrincipal User user, @PathVariable Long flareId,
                                      @PathVariable Long messageId) {
        return questionService.fold(user, flareId, messageId, false);
    }

    /** 질문자가 여기까지 읽었다. 화면이 질문자의 대화창에 새 메시지가 보일 때 부른다. 질문자가 아니면 아무 일도 없다. */
    @PostMapping("/question/seen")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void markSeen(@AuthenticationPrincipal User user, @PathVariable Long flareId,
                         @RequestParam Long messageId) {
        questionService.markSeen(user, flareId, messageId);
    }

    /** 질문자의 "더 궁금해요". */
    @PostMapping("/question/more")
    public FlareResponse wantMore(@AuthenticationPrincipal User user, @PathVariable Long flareId) {
        return questionService.setWantsMore(user, flareId, true);
    }

    @DeleteMapping("/question/more")
    public FlareResponse cancelWantMore(@AuthenticationPrincipal User user, @PathVariable Long flareId) {
        return questionService.setWantsMore(user, flareId, false);
    }
}
