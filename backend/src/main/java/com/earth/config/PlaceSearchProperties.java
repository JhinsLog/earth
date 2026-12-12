package com.earth.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * 지명·장소 검색(D-34). OpenStreetMap의 Nominatim 공개 서버를 백엔드가 대신 부른다.
 *
 * <p>공개 서버 이용 정책(operations.osmfoundation.org/policies/nominatim)이 조건이다: 서버 전체에서 초당 1회 이하,
 * 결과는 캐시, 입력 중 자동 완성 금지, 앱을 알 수 있는 User-Agent, OSM 출처 표기. 그래서 브라우저가 직접 부르지 않고
 * 이 서버가 모아서 부른다 — 사용자의 IP도 Nominatim에 넘어가지 않는다.
 *
 * @param baseUrl          Nominatim 주소
 * @param userAgent        앱을 알리는 User-Agent. 개인 연락처는 넣지 않고 공개 저장소 주소만 쓴다
 * @param minIntervalMs    Nominatim 호출 간격(서버 전체). 정책은 1초, 여유를 둔다
 * @param maxWaitMs        간격을 기다리다 포기하는 시간. 넘으면 "검색이 몰린다"고 알린다
 * @param perMinute        접속지(IP)마다 1분에 받는 검색 수
 * @param cacheDays        같은 검색어의 결과를 다시 쓰는 기간. 지명 경계는 거의 바뀌지 않는다
 * @param photonUrl        자동 완성 출처(Photon). 입력 중 후보를 주도록 만든 OSM 검색이다(D-35). Nominatim은 정책상 자동 완성 금지
 * @param suggestPerMinute 접속지마다 1분에 받는 자동 완성 요청 수. 글자마다 부르므로 검색보다 넉넉하다
 * @param circleRadiusM    지역이 아닌 장소(역·건물)를 표시할 원의 반지름. 프론트가 그린다. 지름 50m는 역 하나보다 작아 점처럼 보였다(2026-12-13)
 */
@ConfigurationProperties(prefix = "earth.place-search")
public record PlaceSearchProperties(
        @DefaultValue("https://nominatim.openstreetmap.org") String baseUrl,
        @DefaultValue("Earth/1.0 (+https://github.com/JhinsLog/earth)") String userAgent,
        @DefaultValue("1100") long minIntervalMs,
        @DefaultValue("4000") long maxWaitMs,
        @DefaultValue("10") int perMinute,
        @DefaultValue("7") int cacheDays,
        @DefaultValue("50") int circleRadiusM,
        @DefaultValue("https://photon.komoot.io") String photonUrl,
        @DefaultValue("60") int suggestPerMinute) {
}
