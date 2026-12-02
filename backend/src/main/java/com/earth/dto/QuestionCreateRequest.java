package com.earth.dto;

import com.earth.domain.flare.FlareCategory;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * 질문 핑 등록(D-28). 질문 한 줄과 위치만 있으면 된다. 분류는 고르지 않으면 기타다 — 무슨 일인지 몰라서 묻는 것이다.
 * 위치는 질문할 자리이고 질문자가 있는 곳이 아니다. 서버는 질문자의 위치를 받지 않는다.
 */
public record QuestionCreateRequest(
        @NotBlank @Size(max = 80) String question,
        FlareCategory category,
        @NotNull @DecimalMin("-90.0") @DecimalMax("90.0") Double latitude,
        @NotNull @DecimalMin("-180.0") @DecimalMax("180.0") Double longitude
) {
}
