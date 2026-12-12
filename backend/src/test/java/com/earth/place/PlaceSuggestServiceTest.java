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

/** Photon 응답은 2026-12-13 실제 "광명" 응답(지역·역만 거른 것)의 모양을 줄여 옮겼다. */
class PlaceSuggestServiceTest extends IntegrationTest {

    private static final String GWANGMYEONG = """
            {"features":[
             {"geometry":{"coordinates":[126.8847,37.4164]},"properties":{"osm_type":"N","osm_id":2847440772,"osm_key":"railway",
              "osm_value":"station","name":"광명","city":"광명시","state":"경기도","country":"대한민국"}},
             {"geometry":{"coordinates":[126.8848,37.4158]},"properties":{"osm_type":"N","osm_id":5773411574,"osm_key":"railway",
              "osm_value":"halt","name":"광명","city":"광명시","state":"경기도","country":"대한민국"}},
             {"geometry":{"coordinates":[126.8644,37.4785]},"properties":{"osm_type":"R","osm_id":2409171,"osm_key":"place",
              "osm_value":"city","name":"광명시","state":"경기도","country":"대한민국","extent":[126.81,37.49,126.90,37.40]}},
             {"geometry":{"coordinates":[126.8545,37.4794]},"properties":{"osm_type":"N","osm_id":6048953566,"osm_key":"railway",
              "osm_value":"station","name":"광명사거리","district":"광명4동","city":"광명시","state":"경기도","country":"대한민국"}},
             {"geometry":{"coordinates":[126.85,37.47]},"properties":{"osm_type":"R","osm_id":1,"osm_key":"boundary",
              "osm_value":"administrative","name":"광명5동","city":"광명시","country":"대한민국"}},
             {"geometry":{"coordinates":[126.86,37.48]},"properties":{"osm_type":"R","osm_id":2,"osm_key":"boundary",
              "osm_value":"administrative","name":"광명1동","city":"광명시","country":"대한민국"}},
             {"geometry":{"coordinates":[126.87,37.48]},"properties":{"osm_type":"R","osm_id":3,"osm_key":"boundary",
              "osm_value":"administrative","name":"광명6동","city":"광명시","country":"대한민국"}}
            ]}
            """;

    @Autowired
    StringRedisTemplate redis;
    @Autowired
    ObjectMapper objectMapper;

    private class FakePhoton extends PhotonClient {
        final List<String> queries = new ArrayList<>();
        private final String answer;

        FakePhoton(String answer) {
            super(properties(60));
            this.answer = answer;
        }

        @Override
        public JsonNode suggest(String query) {
            queries.add(query);
            if (answer == null) throw new IllegalStateException("Photon 요청 실패: 시험");
            return objectMapper.readTree(answer);
        }
    }

    private static PlaceSearchProperties properties(int suggestPerMinute) {
        return new PlaceSearchProperties("http://unused", "test", 1, 2000, 10, 7, 50, "http://unused", suggestPerMinute);
    }

    private PlaceSuggestService service(FakePhoton photon, int perMinute) {
        return new PlaceSuggestService(photon, redis, objectMapper, properties(perMinute));
    }

    private static String unique(String prefix) {
        return prefix + UUID.randomUUID().toString().substring(0, 6);
    }

    @Test
    @DisplayName("'광명' → 광명역·광명시·광명사거리역… 다섯 개까지. 역은 '역'을 붙이고, 같은 역 지점은 묶는다")
    void suggestsRegionsAndStations() {
        List<PlaceResponse> results = service(new FakePhoton(GWANGMYEONG), 60).suggest(unique("광명"), UUID.randomUUID().toString());

        assertThat(results).extracting(PlaceResponse::name)
                .containsExactly("광명역", "광명시", "광명사거리역", "광명5동", "광명1동");
        PlaceResponse station = results.getFirst();
        assertThat(station.kind()).isEqualTo("PLACE");
        assertThat(station.osmRef()).isNull();
        assertThat(station.circleRadiusM()).isGreaterThanOrEqualTo(50); // 두 지점(약 70m)을 묶었다
        assertThat(station.address()).isEqualTo("광명시, 경기도, 대한민국");

        PlaceResponse city = results.get(1);
        assertThat(city.kind()).isEqualTo("AREA");
        assertThat(city.osmRef()).isEqualTo("R2409171");
        assertThat(city.geometry()).isNull(); // 경계는 고를 때 받는다
        assertThat(city.bbox()).containsExactly(126.81, 37.40, 126.90, 37.49);
    }

    @Test
    @DisplayName("같은 글자는 캐시에서 주고, Photon이 실패하면 오류 대신 빈 목록(캐시하지 않음)")
    void cachesAndDegrades() {
        FakePhoton photon = new FakePhoton(GWANGMYEONG);
        PlaceSuggestService service = service(photon, 60);
        String q = unique("광명");
        service.suggest(q, "a" + q);
        service.suggest(q, "b" + q);
        assertThat(photon.queries).hasSize(1);

        FakePhoton failing = new FakePhoton(null);
        String q2 = unique("광");
        assertThat(service(failing, 60).suggest(q2, "c" + q2)).isEmpty();
        assertThat(service(failing, 60).suggest(q2, "d" + q2)).isEmpty();
        assertThat(failing.queries).hasSize(2);
    }

    @Test
    @DisplayName("빈 글자·40자 초과는 부르지 않고, 접속지마다 1분 한도를 넘으면 429")
    void limits() {
        FakePhoton photon = new FakePhoton("{\"features\":[]}");
        PlaceSuggestService service = service(photon, 2);
        assertThat(service.suggest("  ", "x")).isEmpty();
        assertThat(service.suggest("가".repeat(41), "x")).isEmpty();
        assertThat(photon.queries).isEmpty();

        String ip = UUID.randomUUID().toString();
        service.suggest(unique("a"), ip);
        service.suggest(unique("b"), ip);
        assertThatThrownBy(() -> service.suggest(unique("c"), ip))
                .isInstanceOfSatisfying(EarthApiException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.PLACE_SEARCH_RATE_LIMITED));
    }
}
