package com.earth.place;

import com.earth.config.PlaceSearchProperties;
import com.earth.dto.PlaceResponse;
import com.earth.exception.EarthApiException;
import com.earth.exception.ErrorCode;
import com.earth.support.IntegrationTest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Nominatim 응답은 2026-12-13 실제 응답의 모양을 줄여 옮겼다. 캐시·한도·차례는 실제 Redis로 검증한다.
 */
class PlaceSearchServiceTest extends IntegrationTest {

    private static final String GWANAK = """
            [{"osm_type":"relation","osm_id":2297418,"lat":"37.4653","lon":"126.9438","category":"boundary",
              "type":"administrative","name":"관악구","display_name":"관악구, 서울특별시, 대한민국",
              "boundingbox":["37.4335","37.4949","126.8994","126.9877"],
              "geojson":{"type":"Polygon","coordinates":[[[126.90,37.44],[126.98,37.44],[126.98,37.49],[126.90,37.44]]]}}]
            """;
    // "강남역" 그대로 찾으면 버스 정류장만 나온다. "강남 station"이면 같은 역의 노드 둘(약 180m 떨어짐)이 나온다.
    private static final String GANGNAM_STATION = """
            [{"osm_type":"node","osm_id":1,"lat":"37.4964624","lon":"127.0282667","category":"railway","type":"station",
              "name":"강남","display_name":"강남, 강남대로, 역삼1동, 강남구, 서울특별시, 06621, 대한민국",
              "boundingbox":["37.4964","37.4965","127.0282","127.0283"],"geojson":{"type":"Point","coordinates":[127.0282667,37.4964624]}},
             {"osm_type":"node","osm_id":2,"lat":"37.4980418","lon":"127.0279845","category":"railway","type":"station",
              "name":"강남","display_name":"강남, 테헤란로, 역삼1동, 강남구, 서울특별시, 06134, 대한민국",
              "boundingbox":["37.4980","37.4981","127.0279","127.0280"],"geojson":{"type":"Point","coordinates":[127.0279845,37.4980418]}}]
            """;

    @Autowired
    StringRedisTemplate redis;
    @Autowired
    ObjectMapper objectMapper;

    /** 받은 검색어를 기록하고, 정해 둔 응답을 돌려준다. */
    private class FakeNominatim extends NominatimClient {
        final List<String> queries = new ArrayList<>();
        private final java.util.function.Function<String, String> answer;

        FakeNominatim(java.util.function.Function<String, String> answer) {
            super(properties(10));
            this.answer = answer;
        }

        @Override
        public JsonNode search(String query) {
            queries.add(query);
            return objectMapper.readTree(answer.apply(query));
        }

        @Override
        public JsonNode lookup(String osmType, long osmId, double threshold) {
            queries.add("lookup " + osmType + osmId);
            return objectMapper.readTree(answer.apply("lookup"));
        }
    }

    private static PlaceSearchProperties properties(int perMinute) {
        return new PlaceSearchProperties("http://unused", "test", 1, 2000, perMinute, 7, 50, "http://unused", 60);
    }

    private PlaceSearchService service(FakeNominatim nominatim, int perMinute) {
        return new PlaceSearchService(nominatim, redis, objectMapper, properties(perMinute));
    }

    private static String ip() {
        return UUID.randomUUID().toString();
    }

    @Test
    @DisplayName("행정구역은 경계(AREA)를 돌려준다")
    void areaWithBoundary() {
        String query = "관악구 " + UUID.randomUUID();
        List<PlaceResponse> results = service(new FakeNominatim(q -> GWANAK), 10).search(query, ip());

        assertThat(results).hasSize(1);
        PlaceResponse gwanak = results.getFirst();
        assertThat(gwanak.kind()).isEqualTo("AREA");
        assertThat(gwanak.name()).isEqualTo("관악구");
        assertThat(gwanak.geometry().path("type").asString()).isEqualTo("Polygon");
        assertThat(gwanak.bbox()).containsExactly(126.8994, 37.4335, 126.9877, 37.4949);
    }

    @Test
    @DisplayName("'~역'은 역으로 먼저 찾고, 노선별 지점은 가운데를 중심으로 모두 덮는 원 하나로 묶는다")
    void stationFirst() {
        FakeNominatim nominatim = new FakeNominatim(q -> q.endsWith(" station") ? GANGNAM_STATION : "[]");
        String stem = "강남" + UUID.randomUUID().toString().substring(0, 4);
        List<PlaceResponse> results = service(nominatim, 10).search(stem + "역", ip());

        assertThat(nominatim.queries).containsExactly(stem + " station");
        assertThat(results).hasSize(1);
        assertThat(results.getFirst().kind()).isEqualTo("PLACE");
        assertThat(results.getFirst().name()).isEqualTo("강남역");
        PlaceResponse gangnam = results.getFirst();
        assertThat(gangnam.geometry()).isNull();
        // 두 지점(2호선·신분당선, 약 177m) 가운데. 반지름은 가운데에서 각 지점까지(약 89m) + 여유 20m.
        assertThat(gangnam.latitude()).isCloseTo(37.4972521, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(gangnam.longitude()).isCloseTo(127.0281256, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(gangnam.circleRadiusM()).isBetween(105, 112);
    }

    @Test
    @DisplayName("지점이 하나뿐인 장소는 기본 반지름(50m) 그대로다")
    void singlePlaceKeepsDefaultRadius() {
        String one = "[" + objectMapper.readTree(GANGNAM_STATION).get(0) + "]";
        List<PlaceResponse> results = service(new FakeNominatim(q -> q.endsWith(" station") ? one : "[]"), 10)
                .search("단일" + UUID.randomUUID().toString().substring(0, 4) + "역", ip());
        assertThat(results.getFirst().circleRadiusM()).isEqualTo(50);
        assertThat(results.getFirst().latitude()).isEqualTo(37.4964624);
    }

    @Test
    @DisplayName("역으로 찾아 없으면 검색어 그대로 다시 찾는다")
    void stationFallback() {
        FakeNominatim nominatim = new FakeNominatim(q -> q.endsWith(" station") ? "[]" : GWANAK);
        String query = "없는" + UUID.randomUUID().toString().substring(0, 4) + "역";
        assertThat(service(nominatim, 10).search(query, ip())).hasSize(1);
        assertThat(nominatim.queries).hasSize(2).last().isEqualTo(query);
    }

    @Test
    @DisplayName("같은 검색어는 캐시에서 준다 — Nominatim을 다시 부르지 않는다(대소문자·공백 차이도 같은 검색어)")
    void cachesResults() {
        FakeNominatim nominatim = new FakeNominatim(q -> GWANAK);
        PlaceSearchService service = service(nominatim, 10);
        String id = UUID.randomUUID().toString().substring(0, 8);

        service.search("Gwanak " + id, ip());
        List<PlaceResponse> again = service.search("  gwanak   " + id.toUpperCase() + " ", ip());

        assertThat(nominatim.queries).hasSize(1);
        assertThat(again.getFirst().geometry().path("type").asString()).isEqualTo("Polygon");
    }

    @Test
    @DisplayName("접속지마다 1분 한도를 넘으면 429")
    void rateLimited() {
        PlaceSearchService service = service(new FakeNominatim(q -> "[]"), 2);
        String ip = ip();
        service.search("a" + UUID.randomUUID(), ip);
        service.search("b" + UUID.randomUUID(), ip);
        assertThatThrownBy(() -> service.search("c" + UUID.randomUUID(), ip))
                .isInstanceOfSatisfying(EarthApiException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.PLACE_SEARCH_RATE_LIMITED));
        // 다른 접속지는 영향이 없다.
        assertThat(service.search("d" + UUID.randomUUID(), ip())).isEmpty();
    }

    @Test
    @DisplayName("빈 검색어·80자 초과는 거절하고, 제어 문자와 겹친 공백은 정리한다")
    void validatesQuery() {
        PlaceSearchService service = service(new FakeNominatim(q -> "[]"), 10);
        assertThatThrownBy(() -> service.search("   ", ip()))
                .isInstanceOfSatisfying(EarthApiException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.INVALID_PLACE_QUERY));
        assertThatThrownBy(() -> service.search("가".repeat(81), ip())).isInstanceOf(EarthApiException.class);
        assertThat(PlaceSearchService.normalize(" 서울\t관악구\n ")).isEqualTo("서울 관악구");
    }

    @Test
    @DisplayName("후보에서 고른 지역은 OSM 참조로 경계를 받고, 두 번째부터는 캐시에서 준다. 형식이 틀린 참조는 거절한다")
    void lookupByRef() {
        FakeNominatim nominatim = new FakeNominatim(q -> GWANAK);
        PlaceSearchService service = service(nominatim, 10);
        String ref = "R" + (System.nanoTime() % 1_000_000_000L);

        PlaceResponse first = service.lookup(ref, ip());
        PlaceResponse again = service.lookup(ref, ip());

        assertThat(first.kind()).isEqualTo("AREA");
        assertThat(first.geometry().path("type").asString()).isEqualTo("Polygon");
        assertThat(again.name()).isEqualTo("관악구");
        assertThat(nominatim.queries).containsExactly("lookup " + ref);
        assertThatThrownBy(() -> service.lookup("N123", ip()))
                .isInstanceOfSatisfying(EarthApiException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.INVALID_PLACE_QUERY));
        assertThatThrownBy(() -> service.lookup("R1&x=2", ip())).isInstanceOf(EarthApiException.class);
    }
}
