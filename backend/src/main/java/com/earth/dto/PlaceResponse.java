package com.earth.dto;

import tools.jackson.databind.JsonNode;

/**
 * 검색 결과 하나(D-34).
 *
 * @param kind      AREA면 행정구역·섬 같은 지역이라 경계(geometry)를 띠로 그리고, PLACE면 역·건물 같은 장소라 중심에
 *                  반지름 {@code circleRadiusM}의 원을 그린다
 * @param name      짧은 이름("관악구")
 * @param address   상위 지역까지 붙은 이름("관악구, 서울특별시, 대한민국")
 * @param bbox      [서, 남, 동, 북]. 화면을 맞추는 데 쓴다
 * @param geometry  AREA일 때만 GeoJSON(Polygon·MultiPolygon). 너무 크면 null이고 bbox만 쓴다. 자동 완성 후보는 가볍게 주려고
 *                  늘 null이다 — 고르면 osmRef로 경계를 받는다
 * @param osmRef    자동 완성 후보 중 지역(AREA)의 OSM 참조("R2409171"). 고를 때 GET /api/geo/place?ref=로 경계를 받는다. 그 밖에는 null
 */
public record PlaceResponse(String kind, String name, String address, double latitude, double longitude,
                            double[] bbox, JsonNode geometry, int circleRadiusM,
                            String osmRef) {

    public PlaceResponse withName(String newName) {
        return new PlaceResponse(kind, newName, address, latitude, longitude, bbox, geometry, circleRadiusM, osmRef);
    }
}
