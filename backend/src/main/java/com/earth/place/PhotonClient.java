package com.earth.place;

import com.earth.config.PlaceSearchProperties;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

import java.net.http.HttpClient;
import java.time.Duration;

/**
 * Photon(komoot) 자동 완성 호출만 맡는다(D-35). Nominatim과 같은 OSM 자료를 쓰지만 앞글자로 찾도록 만들어져 있다.
 *
 * <p>지역(place, 행정 경계)과 역(railway station·halt)만 받는다. 거르지 않으면 "광명"에 버스 정류장·식당·학교가 앞을 채워
 * 광명시가 15번째에 나왔다(2026-12-13 측정). 거르면 광명역·광명시·광명사거리역·광명1~7동 순이다.
 * 사용자 위치(lat/lon 가중)는 보내지 않는다 — 지도 중심도 사는 곳을 짐작하게 할 수 있다.
 */
@Component
public class PhotonClient {

    private static final int LIMIT = 15;

    private final RestClient rest;

    public PhotonClient(PlaceSearchProperties properties) {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build());
        // 글자를 치는 동안 기다리게 하면 후보가 늦게 떠 쓸모가 없다. 짧게 끊는다.
        factory.setReadTimeout(Duration.ofSeconds(4));
        this.rest = RestClient.builder()
                .requestFactory(factory)
                .baseUrl(properties.photonUrl())
                .defaultHeader("User-Agent", properties.userAgent())
                .build();
    }

    public JsonNode suggest(String query) {
        try {
            return rest.get().uri(b -> b.path("/api/")
                    .queryParam("q", query)
                    .queryParam("limit", LIMIT)
                    .queryParam("osm_tag", "place")
                    .queryParam("osm_tag", "boundary:administrative")
                    .queryParam("osm_tag", "railway:station")
                    .queryParam("osm_tag", "railway:halt")
                    .build()).retrieve().body(JsonNode.class);
        } catch (RuntimeException e) {
            throw new IllegalStateException("Photon 요청 실패: " + e.getClass().getSimpleName(), e);
        }
    }
}
