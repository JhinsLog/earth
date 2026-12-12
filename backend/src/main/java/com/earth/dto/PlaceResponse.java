package com.earth.dto;

import tools.jackson.databind.JsonNode;

/**
 * 검색 결과 하나(D-34).
 *
 * @param kind      AREA면 행정구역·섬 같은 지역이라 경계(geometry)를 띠로 그리고, PLACE면 역·건물 같은 장소라 중심에
 *                  지름 {@code circleDiameterM}의 원을 그린다
 * @param name      짧은 이름("관악구")
 * @param address   상위 지역까지 붙은 이름("관악구, 서울특별시, 대한민국")
 * @param bbox      [서, 남, 동, 북]. 화면을 맞추는 데 쓴다
 * @param geometry  AREA일 때만 GeoJSON(Polygon·MultiPolygon). 너무 크면 null이고 bbox만 쓴다
 */
public record PlaceResponse(String kind, String name, String address, double latitude, double longitude,
                            double[] bbox, JsonNode geometry, int circleDiameterM) {

    public PlaceResponse withName(String newName) {
        return new PlaceResponse(kind, newName, address, latitude, longitude, bbox, geometry, circleDiameterM);
    }
}
