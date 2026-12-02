package com.earth.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * 질문 핑(D-28).
 *
 * @param promoteHelpfulCount 질문자가 아닌 사람들의 "도움이 됐어요"가 이만큼 쌓이면 그 답변으로 질문이 플레어가 된다. 질문자가 답을 보고
 *                            자리를 떠도 좋은 답이 묻히지 않게 하는 보조 길이다. 신고 숨김 기준(3)과 같은 수로 시작한다 — 사용자가 적은
 *                            지금도 닿을 수 있고, 한두 사람이 짜고 올릴 수는 없다. 0으로 떨어지면 답변이 달리자마자 승급하므로 기본값을 둔다.
 */
@ConfigurationProperties(prefix = "earth.question")
public record QuestionProperties(@DefaultValue("3") int promoteHelpfulCount) {
}
