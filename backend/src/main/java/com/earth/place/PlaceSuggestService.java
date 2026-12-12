package com.earth.place;

import com.earth.config.PlaceSearchProperties;
import com.earth.dto.PlaceResponse;
import com.earth.exception.EarthApiException;
import com.earth.exception.ErrorCode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Service;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * 입력 중 지역·역 후보(D-35). "광명"을 치면 광명역·광명시·광명사거리역… 다섯 개까지.
 *
 * <ul>
 *   <li><b>출처는 Photon이다.</b> Nominatim 공개 서버는 자동 완성을 금지한다. Photon은 앞글자 검색용으로 만들어졌고 같은 OSM 자료다</li>
 *   <li><b>후보는 가볍게.</b> 경계는 싣지 않는다. 지역을 고르면 osmRef로 그 하나의 경계만 받는다({@link PlaceSearchService#lookup})</li>
 *   <li><b>실패해도 오류를 띄우지 않는다.</b> 후보는 거들 뿐이다. 빈 목록을 주고, Enter 검색은 그대로 된다</li>
 *   <li>같은 글자는 하루 캐시, 접속지마다 1분 {@code suggestPerMinute}회. 검색어는 로그에 남기지 않는다</li>
 * </ul>
 */
@Service
public class PlaceSuggestService {

    private static final Logger log = LoggerFactory.getLogger(PlaceSuggestService.class);
    static final int MAX_SUGGESTIONS = 5;
    static final int MAX_QUERY_LENGTH = 40;
    private static final String CACHE_PREFIX = "earth:place-suggest:v1:";
    private static final String RATE_PREFIX = "earth:place-suggest:rate:";
    private static final RedisScript<Long> INCREMENT_WITH_TTL = RedisScript.of("""
            local count = redis.call('INCR', KEYS[1])
            if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
            return count
            """, Long.class);

    private final PhotonClient photon;
    private final StringRedisTemplate redis;
    private final ObjectMapper objectMapper;
    private final PlaceSearchProperties properties;

    public PlaceSuggestService(PhotonClient photon, StringRedisTemplate redis, ObjectMapper objectMapper,
                               PlaceSearchProperties properties) {
        this.photon = photon;
        this.redis = redis;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    public List<PlaceResponse> suggest(String rawQuery, String clientIp) {
        String query = PlaceSearchService.normalize(rawQuery);
        if (query.isEmpty() || query.length() > MAX_QUERY_LENGTH) return List.of();
        checkRate(clientIp);

        String cacheKey = CACHE_PREFIX + PlaceSearchService.sha256(query.toLowerCase(Locale.ROOT));
        String cached = redis.opsForValue().get(cacheKey);
        if (cached != null) {
            return objectMapper.readValue(cached, new TypeReference<List<PlaceResponse>>() {
            });
        }
        List<PlaceResponse> results;
        try {
            results = toSuggestions(photon.suggest(query));
        } catch (IllegalStateException e) {
            log.warn("자동 완성 실패: {}", e.getMessage());
            return List.of(); // 실패는 캐시하지 않는다
        }
        redis.opsForValue().set(cacheKey, objectMapper.writeValueAsString(results), Duration.ofDays(1));
        return results;
    }

    List<PlaceResponse> toSuggestions(JsonNode body) {
        List<PlaceResponse> results = new ArrayList<>();
        List<List<double[]>> points = new ArrayList<>();
        JsonNode features = body == null ? null : body.path("features");
        if (features == null || !features.isArray()) return results;
        for (JsonNode feature : features) {
            PlaceResponse place = toSuggestion(feature);
            if (place == null) continue;
            int same = PlaceSearchService.sameAs(results, place);
            if (same >= 0) {
                if (place.kind().equals("PLACE")) points.get(same).add(new double[]{place.latitude(), place.longitude()});
                continue;
            }
            if (results.size() == MAX_SUGGESTIONS) continue; // 다섯을 채운 뒤에도 같은 역의 다른 지점은 묶어야 한다
            results.add(place);
            points.add(new ArrayList<>(List.of(new double[]{place.latitude(), place.longitude()})));
        }
        for (int i = 0; i < results.size(); i++) {
            if (points.get(i).size() > 1) results.set(i, PlaceSearchService.merged(results.get(i), points.get(i)));
        }
        return results;
    }

    private PlaceResponse toSuggestion(JsonNode feature) {
        JsonNode p = feature.path("properties");
        JsonNode c = feature.path("geometry").path("coordinates");
        String name = p.path("name").asString("").strip();
        if (name.isEmpty() || !c.isArray() || c.size() < 2) return null;
        double lon = c.get(0).asDouble();
        double lat = c.get(1).asDouble();
        String key = p.path("osm_key").asString("");
        String type = p.path("osm_type").asString("");
        long id = p.path("osm_id").asLong(0);

        boolean area = (type.equals("R") || type.equals("W")) && (key.equals("place") || key.equals("boundary")) && id > 0;
        // OSM의 역 이름은 "광명"이다. 사람들이 부르는 대로 "광명역"으로 보여 준다(검색과 같은 규칙).
        if (key.equals("railway") && !name.endsWith("역")) name = name + "역";
        String finalName = name;
        String address = Stream.of("district", "city", "county", "state", "country")
                .map(k -> p.path(k).asString("").strip())
                .filter(s -> !s.isEmpty() && !s.equals(finalName))
                .distinct()
                .collect(Collectors.joining(", "));

        int radius = properties.circleRadiusM();
        double[] bbox;
        JsonNode extent = p.path("extent"); // [서, 북, 동, 남]
        if (extent.isArray() && extent.size() == 4) {
            bbox = new double[]{extent.get(0).asDouble(), extent.get(3).asDouble(), extent.get(2).asDouble(), extent.get(1).asDouble()};
        } else {
            double dLat = Math.toDegrees(radius / 6_371_000.0);
            double dLon = dLat / Math.cos(Math.toRadians(lat));
            bbox = new double[]{lon - dLon, lat - dLat, lon + dLon, lat + dLat};
        }
        return new PlaceResponse(area ? "AREA" : "PLACE", name, address, lat, lon, bbox, null, radius,
                area ? type + id : null);
    }

    private void checkRate(String clientIp) {
        String key = RATE_PREFIX + PlaceSearchService.sha256(Objects.requireNonNullElse(clientIp, ""));
        Long count = redis.execute(INCREMENT_WITH_TTL, List.of(key), String.valueOf(Duration.ofMinutes(1).toMillis()));
        if (count != null && count > properties.suggestPerMinute()) {
            throw new EarthApiException(ErrorCode.PLACE_SEARCH_RATE_LIMITED);
        }
    }
}
