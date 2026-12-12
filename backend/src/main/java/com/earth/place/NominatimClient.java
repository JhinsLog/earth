package com.earth.place;

import com.earth.config.PlaceSearchProperties;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

import java.net.http.HttpClient;
import java.time.Duration;

/**
 * Nominatim 호출만 맡는다. 간격·캐시·한도는 {@link PlaceSearchService}가 지킨다.
 * 검색어는 쿼리 파라미터로 인코딩해 보낸다(UriBuilder) — 문자열로 이어 붙이면 "&"가 든 검색어가 다른 파라미터를 덮어쓴다.
 */
@Component
public class NominatimClient {

    /** 경계 단순화 정도(도). 0.0005°는 약 50m — 구·동 경계가 수십 KB 안에 든다(관악구 2KB, 서울 14KB, 2026-12-13 측정). */
    static final double DEFAULT_THRESHOLD = 0.0005;
    private static final int LIMIT = 5;

    private final RestClient rest;

    public NominatimClient(PlaceSearchProperties properties) {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        this.rest = RestClient.builder()
                .requestFactory(factory)
                .baseUrl(properties.baseUrl())
                .defaultHeader("User-Agent", properties.userAgent())
                .defaultHeader("Accept-Language", "ko,en")
                .build();
    }

    public JsonNode search(String query) {
        return call(() -> rest.get().uri(b -> b.path("/search")
                .queryParam("q", query)
                .queryParam("format", "jsonv2")
                .queryParam("polygon_geojson", 1)
                .queryParam("polygon_threshold", DEFAULT_THRESHOLD)
                .queryParam("limit", LIMIT)
                .build()).retrieve().body(JsonNode.class));
    }

    /** 경계가 너무 큰 지역(나라 등)을 더 거칠게 다시 받는다. osmType은 N·W·R 중 하나. */
    public JsonNode lookup(String osmType, long osmId, double threshold) {
        return call(() -> rest.get().uri(b -> b.path("/lookup")
                .queryParam("osm_ids", osmType + osmId)
                .queryParam("format", "jsonv2")
                .queryParam("polygon_geojson", 1)
                .queryParam("polygon_threshold", threshold)
                .build()).retrieve().body(JsonNode.class));
    }

    private static JsonNode call(java.util.function.Supplier<JsonNode> request) {
        try {
            return request.get();
        } catch (RuntimeException e) {
            throw new IllegalStateException("Nominatim 요청 실패: " + e.getClass().getSimpleName(), e);
        }
    }
}
