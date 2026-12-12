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

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 지명·장소 검색(D-34). 지역명이면 경계를, 역·건물 같은 장소면 중심점을 돌려준다.
 *
 * <ul>
 *   <li><b>Nominatim은 서버 전체에서 {@code minIntervalMs}에 한 번만 부른다.</b> Redis {@code SET NX PX}로 차례를 잡는다.
 *       백엔드가 여러 대여도 한 줄로 선다. 차례가 {@code maxWaitMs} 안에 오지 않으면 거절한다(공개 서버 정책 위반보다 낫다)</li>
 *   <li><b>같은 검색어는 캐시에서 준다.</b> 지명 경계는 거의 바뀌지 않는다. 결과가 없던 검색어도 하루 동안 기억해 같은 헛검색이
 *       Nominatim으로 반복해 나가지 않게 한다</li>
 *   <li><b>접속지(IP)마다 1분 한도.</b> 한 사람이 Nominatim 차례를 독차지하지 못하게 한다. IP는 해시로만 1분 둔다</li>
 *   <li>검색어는 로그에 남기지 않는다. 집 주소를 검색할 수도 있다</li>
 * </ul>
 */
@Service
public class PlaceSearchService {

    private static final Logger log = LoggerFactory.getLogger(PlaceSearchService.class);
    static final int MAX_QUERY_LENGTH = 80;
    /** 이보다 큰 경계는 더 거칠게 다시 받는다. 서울(14KB)·대한민국(22KB)은 그대로, 러시아(1MB)는 다시 받는다. */
    static final int MAX_GEOMETRY_CHARS = 200_000;
    /** 경계를 띠로 그리는 분류. 그 밖의 다각형(학교·공원·건물)은 장소로 보고 원을 그린다 — "지역"과 "장소"의 구분이다. */
    private static final Set<String> AREA_CATEGORIES = Set.of("boundary", "place");
    /** "강남역"은 OSM에서 역 이름이 "강남"이라 그대로 찾으면 버스 정류장만 나온다. "강남 station"으로 찾으면 역이 나온다. */
    private static final Set<String> STATION_CATEGORIES = Set.of("railway", "public_transport");
    /**
     * 같은 이름의 장소가 이 거리 안에 여러 개면(노선별 역, 출입구) 한 곳으로 묶는다. 강남역은 OSM에 2호선(사거리)과
     * 신분당선(남쪽 약 180m)이 따로 있어, 먼저 온 하나만 남겼더니 사거리가 아닌 신분당선에 원이 그려졌다(2026-12-13).
     * 그래서 지점들의 가운데를 중심으로, 모든 지점이 들어가도록 원을 키운다(D-34).
     */
    private static final double SAME_PLACE_KM = 0.5;
    /** 묶은 지점이 원 테두리에 걸치지 않고 안쪽에 들도록 더하는 여유(m). */
    private static final int MERGED_MARGIN_M = 20;
    private static final Pattern CONTROL = Pattern.compile("\\p{Cntrl}");
    private static final Pattern SPACES = Pattern.compile("\\s+");
    /** 응답 모양이 바뀌면 판을 올린다. 옛 캐시(v1, 지름)를 새 모양으로 읽지 않게. */
    private static final String CACHE_PREFIX = "earth:place-search:v4:";
    private static final String REF_CACHE_PREFIX = "earth:place-search:ref:v1:";
    /** 경계를 받을 수 있는 OSM 참조. 관계(R)·길(W)만 다각형이 있다. */
    private static final Pattern OSM_REF = Pattern.compile("[RW]\\d{1,12}");
    private static final String RATE_PREFIX = "earth:place-search:rate:";
    private static final String GATE_KEY = "earth:place-search:gate";
    private static final RedisScript<Long> INCREMENT_WITH_TTL = RedisScript.of("""
            local count = redis.call('INCR', KEYS[1])
            if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
            return count
            """, Long.class);

    private final NominatimClient client;
    private final StringRedisTemplate redis;
    private final ObjectMapper objectMapper;
    private final PlaceSearchProperties properties;

    public PlaceSearchService(NominatimClient client, StringRedisTemplate redis, ObjectMapper objectMapper,
                              PlaceSearchProperties properties) {
        this.client = client;
        this.redis = redis;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    public List<PlaceResponse> search(String rawQuery, String clientIp) {
        String query = normalize(rawQuery);
        if (query.isEmpty() || query.length() > MAX_QUERY_LENGTH) {
            throw new EarthApiException(ErrorCode.INVALID_PLACE_QUERY);
        }
        checkRate(clientIp);

        String cacheKey = CACHE_PREFIX + sha256(query.toLowerCase(Locale.ROOT));
        String cached = redis.opsForValue().get(cacheKey);
        if (cached != null) {
            return objectMapper.readValue(cached, new TypeReference<List<PlaceResponse>>() {
            });
        }

        List<PlaceResponse> results;
        try {
            results = fetch(query);
        } catch (IllegalStateException e) {
            log.warn("장소 검색 실패: {}", e.getMessage());
            throw new EarthApiException(ErrorCode.PLACE_SEARCH_UNAVAILABLE);
        }
        Duration ttl = results.isEmpty() ? Duration.ofDays(1) : Duration.ofDays(properties.cacheDays());
        redis.opsForValue().set(cacheKey, objectMapper.writeValueAsString(results), ttl);
        return results;
    }

    /**
     * 자동 완성 후보 중 지역을 골랐을 때 그 경계를 받는다(D-35). 후보 목록에는 경계를 싣지 않는다 — 글자를 칠 때마다 다섯 지역의
     * 경계를 내려보내면 무겁고, Photon은 경계를 주지 않는다. 고른 하나만 Nominatim에서 OSM 참조로 받는다(검색과 같은 차례·캐시·한도).
     */
    public PlaceResponse lookup(String ref, String clientIp) {
        if (ref == null || !OSM_REF.matcher(ref).matches()) throw new EarthApiException(ErrorCode.INVALID_PLACE_QUERY);
        checkRate(clientIp);
        String cacheKey = REF_CACHE_PREFIX + ref;
        String cached = redis.opsForValue().get(cacheKey);
        if (cached != null) return objectMapper.readValue(cached, PlaceResponse.class);

        PlaceResponse place;
        try {
            waitForTurn();
            JsonNode found = client.lookup(ref.substring(0, 1), Long.parseLong(ref.substring(1)),
                    NominatimClient.DEFAULT_THRESHOLD);
            if (found == null || !found.isArray() || found.isEmpty()) throw new EarthApiException(ErrorCode.PLACE_NOT_FOUND);
            JsonNode item = found.get(0);
            place = toPlace(item, item.path("category").asString(""));
        } catch (IllegalStateException e) {
            log.warn("장소 경계 조회 실패: {}", e.getMessage());
            throw new EarthApiException(ErrorCode.PLACE_SEARCH_UNAVAILABLE);
        }
        if (place == null) throw new EarthApiException(ErrorCode.PLACE_NOT_FOUND);
        redis.opsForValue().set(cacheKey, objectMapper.writeValueAsString(place), Duration.ofDays(properties.cacheDays()));
        return place;
    }

    private List<PlaceResponse> fetch(String query) {
        if (query.length() >= 2 && query.endsWith("역")) {
            String stem = query.substring(0, query.length() - 1).strip();
            waitForTurn();
            List<PlaceResponse> stations = toResults(client.search(stem + " station"), true);
            if (!stations.isEmpty()) return stations;
        }
        waitForTurn();
        return toResults(client.search(query), false);
    }

    private List<PlaceResponse> toResults(JsonNode items, boolean stationsOnly) {
        List<PlaceResponse> results = new ArrayList<>();
        // results[i]에 묶인 지점들(위도, 경도). 장소만 묶는다.
        List<List<double[]>> points = new ArrayList<>();
        if (items == null || !items.isArray()) return results;
        for (JsonNode item : items) {
            String category = item.path("category").asString("");
            if (stationsOnly && !STATION_CATEGORIES.contains(category)) continue;
            PlaceResponse place = toPlace(item, category);
            if (place == null) continue;
            // OSM의 역 이름은 "강남"이다. 사용자는 "강남역"으로 찾았으니 그렇게 보여 준다.
            if (stationsOnly && !place.name().endsWith("역")) place = place.withName(place.name() + "역");
            int same = sameAs(results, place);
            if (same >= 0) {
                if (place.kind().equals("PLACE")) points.get(same).add(new double[]{place.latitude(), place.longitude()});
                continue;
            }
            results.add(place);
            points.add(new ArrayList<>(List.of(new double[]{place.latitude(), place.longitude()})));
        }
        for (int i = 0; i < results.size(); i++) {
            if (points.get(i).size() > 1) results.set(i, merged(results.get(i), points.get(i)));
        }
        return results;
    }

    /** 묶인 지점들의 가운데를 중심으로, 모든 지점이 들어가는 원. 기본 반지름보다 작아지지는 않는다. */
    static PlaceResponse merged(PlaceResponse first, List<double[]> points) {
        double lat = points.stream().mapToDouble(p -> p[0]).average().orElseThrow();
        double lon = points.stream().mapToDouble(p -> p[1]).average().orElseThrow();
        double farthestM = points.stream().mapToDouble(p -> distanceKm(lat, lon, p[0], p[1]) * 1000).max().orElse(0);
        int radius = Math.max(first.circleRadiusM(), (int) Math.ceil(farthestM) + MERGED_MARGIN_M);
        double dLat = Math.toDegrees(radius / 6_371_000.0);
        double dLon = dLat / Math.cos(Math.toRadians(lat));
        return new PlaceResponse(first.kind(), first.name(), first.address(), lat, lon,
                new double[]{lon - dLon, lat - dLat, lon + dLon, lat + dLat}, first.geometry(), radius, first.osmRef());
    }

    PlaceResponse toPlace(JsonNode item, String category) {
        double lat;
        double lon;
        double[] bbox;
        try {
            lat = Double.parseDouble(item.path("lat").asString());
            lon = Double.parseDouble(item.path("lon").asString());
            JsonNode b = item.path("boundingbox"); // [남, 북, 서, 동] 문자열
            bbox = new double[]{Double.parseDouble(b.get(2).asString()), Double.parseDouble(b.get(0).asString()),
                    Double.parseDouble(b.get(3).asString()), Double.parseDouble(b.get(1).asString())};
        } catch (RuntimeException e) {
            return null; // 좌표를 읽을 수 없는 항목은 건너뛴다
        }
        String address = item.path("display_name").asString("");
        String name = item.path("name").asString("");
        if (name.isBlank()) name = address.split(",")[0].strip();

        JsonNode geometry = item.path("geojson");
        String geometryType = geometry.path("type").asString("");
        boolean area = AREA_CATEGORIES.contains(category)
                && (geometryType.equals("Polygon") || geometryType.equals("MultiPolygon"));
        if (!area) {
            return new PlaceResponse("PLACE", name, address, lat, lon, bbox, null, properties.circleRadiusM(), null);
        }
        if (geometry.toString().length() > MAX_GEOMETRY_CHARS) {
            geometry = coarser(item, bbox);
        }
        return new PlaceResponse("AREA", name, address, lat, lon, bbox, geometry, properties.circleRadiusM(), null);
    }

    /** 나라처럼 큰 경계를 크기에 맞춰 거칠게 다시 받는다. 그래도 크면 경계 없이 bbox만 준다. */
    private JsonNode coarser(JsonNode item, double[] bbox) {
        String osmType = switch (item.path("osm_type").asString("")) {
            case "relation" -> "R";
            case "way" -> "W";
            default -> null;
        };
        long osmId = item.path("osm_id").asLong(0);
        if (osmType == null || osmId <= 0) return null;
        double span = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]);
        waitForTurn();
        JsonNode found = client.lookup(osmType, osmId, Math.max(0.005, span / 1000));
        JsonNode geometry = found != null && found.isArray() && !found.isEmpty() ? found.get(0).path("geojson") : null;
        return geometry != null && !geometry.isMissingNode() && geometry.toString().length() <= MAX_GEOMETRY_CHARS
                ? geometry : null;
    }

    /** 이미 담은 결과 중 같은 이름·종류로 가까이 있는 것의 위치. 없으면 -1. */
    static int sameAs(List<PlaceResponse> results, PlaceResponse place) {
        for (int i = 0; i < results.size(); i++) {
            PlaceResponse r = results.get(i);
            if (r.name().equals(place.name()) && r.kind().equals(place.kind())
                    && distanceKm(r.latitude(), r.longitude(), place.latitude(), place.longitude()) <= SAME_PLACE_KM) {
                return i;
            }
        }
        return -1;
    }

    /** Nominatim 차례를 잡는다. 서버 전체에서 minIntervalMs에 한 번. */
    private void waitForTurn() {
        long deadline = System.nanoTime() + Duration.ofMillis(properties.maxWaitMs()).toNanos();
        while (!Boolean.TRUE.equals(redis.opsForValue()
                .setIfAbsent(GATE_KEY, "1", Duration.ofMillis(properties.minIntervalMs())))) {
            if (System.nanoTime() > deadline) throw new EarthApiException(ErrorCode.PLACE_SEARCH_BUSY);
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new EarthApiException(ErrorCode.PLACE_SEARCH_BUSY);
            }
        }
    }

    void checkRate(String clientIp) {
        String key = RATE_PREFIX + sha256(clientIp == null ? "" : clientIp);
        Long count = redis.execute(INCREMENT_WITH_TTL, List.of(key), String.valueOf(Duration.ofMinutes(1).toMillis()));
        if (count != null && count > properties.perMinute()) {
            throw new EarthApiException(ErrorCode.PLACE_SEARCH_RATE_LIMITED);
        }
    }

    static String normalize(String raw) {
        if (raw == null) return "";
        return SPACES.matcher(CONTROL.matcher(raw).replaceAll(" ")).replaceAll(" ").strip();
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static double distanceKm(double lat1, double lon1, double lat2, double lon2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * 6371 * Math.asin(Math.sqrt(h));
    }
}
