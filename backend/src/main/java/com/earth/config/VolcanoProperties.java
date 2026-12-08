package com.earth.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Smithsonian·USGS 주간 화산 활동 보고(Weekly Volcanic Activity Report)를 공공 정보 플레어로 만드는 수집기. 인증키가 필요 없다.
 *
 * @param enabled           끄면 수집하지 않는다(테스트에서 끈다)
 * @param feedUrl           주간 보고 RSS 주소
 * @param refreshIntervalMs 수집 주기. 보고는 주 1회(목요일)라 6시간이면 충분하다
 * @param displayDays       분화 날짜부터 이 날수 동안만 띄운다(D-33). 새 분화 날짜가 없으면 그 뒤 내린다
 */
@ConfigurationProperties(prefix = "earth.volcanoes")
public record VolcanoProperties(
        @DefaultValue("false") boolean enabled,
        @DefaultValue("https://volcano.si.edu/news/WeeklyVolcanoRSS.xml") String feedUrl,
        @DefaultValue("21600000") long refreshIntervalMs,
        @DefaultValue("3") int displayDays) {
}
