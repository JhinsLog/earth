package com.earth.volcano;

import com.earth.domain.flare.FlareCategory;
import com.earth.service.ExternalFlareSyncService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class VolcanoReportsTest {

    private static final Duration DISPLAY = Duration.ofDays(3);
    // 2026-10-15T07:11:08Z 발행. 실제 피드(2026-10-15)의 모양을 줄여 옮겼다.
    private static final Instant PUBLISHED = Instant.parse("2026-10-15T07:11:08Z");

    private static final String FEED = """
            <?xml version="1.0" encoding="ISO-8859-1"?>
            <rss version="2.0" xmlns:georss="http://www.georss.org/georss">
            <channel>
            <title>Smithsonian / USGS Weekly Volcanic Activity Report</title>
            <item>
            <title>Krakatau (Indonesia) - Report for 8 October-14 October 2026 - New Eruptive Activity</title>
            <description>&lt;p&gt;The alert level remained at 2 (on a scale of 1-4)...&lt;/p&gt;</description>
            <guid isPermaLink="true">https://volcano.si.edu/reports_weekly.cfm#vn_262000</guid>
            <pubDate>Thu, 15 Oct 2026 03:11:08 -0400</pubDate>
            <georss:point>-6.1009 105.4233</georss:point>
            </item>
            <item>
            <title>Etna (Italy) - Report for 8 October-14 October 2026 - Continuing Eruptive Activity</title>
            <guid isPermaLink="true">https://volcano.si.edu/reports_weekly.cfm#vn_211060</guid>
            <pubDate>Thu, 15 Oct 2026 03:11:08 -0400</pubDate>
            <georss:point>37.748 14.999</georss:point>
            </item>
            <item>
            <title>Somewhere (Chile) - Report for 8 October-14 October 2026 - New Unrest</title>
            <guid isPermaLink="true">https://volcano.si.edu/reports_weekly.cfm#vn_999999</guid>
            <pubDate>Thu, 15 Oct 2026 03:11:08 -0400</pubDate>
            <georss:point>-35.0 -70.0</georss:point>
            </item>
            <item>
            <title>Aso (Japan) - Report for 8 October-14 October 2026 - Continuing Eruptive Activity</title>
            <guid isPermaLink="true">https://volcano.si.edu/reports_weekly.cfm#vn_282110</guid>
            <pubDate>Thu, 15 Oct 2026 03:11:08 -0400</pubDate>
            <georss:point>32.884 131.104</georss:point>
            </item>
            </channel>
            </rss>
            """;

    private static List<VolcanoReport> parse(String xml) {
        return VolcanoReportClient.parse(xml.strip().getBytes(StandardCharsets.ISO_8859_1));
    }

    @Test
    @DisplayName("분화 항목만 고르고, 이름·나라·좌표·새 분화 여부·발행 시각을 읽는다")
    void parsesEruptionsOnly() {
        List<VolcanoReport> reports = parse(FEED);

        assertThat(reports).extracting(VolcanoReport::name).containsExactly("Krakatau", "Etna", "Aso");
        VolcanoReport krakatau = reports.getFirst();
        assertThat(krakatau.volcanoNumber()).isEqualTo("262000");
        assertThat(krakatau.country()).isEqualTo("Indonesia");
        assertThat(krakatau.newActivity()).isTrue();
        assertThat(krakatau.latitude()).isEqualTo(-6.1009);
        assertThat(krakatau.longitude()).isEqualTo(105.4233);
        assertThat(krakatau.publishedAt()).isEqualTo(PUBLISHED);
        assertThat(reports.get(1).newActivity()).isFalse();
        assertThat(krakatau.lastActivityOn()).isNull(); // 본문에 날짜가 없다
    }

    @Test
    @DisplayName("한반도 인근(기상청 우선 구역) 화산은 넣지 않고, 본문에는 경보 문구 없이 사실과 출처만 담는다")
    void skipsNearKoreaAndKeepsOnlyFacts() {
        List<ExternalFlareSyncService.Draft> drafts =
                VolcanoReports.toDrafts(parse(FEED), PUBLISHED.plus(Duration.ofDays(1)), DISPLAY);

        assertThat(drafts).extracting(ExternalFlareSyncService.Draft::externalId).containsExactly("262000", "211060");
        ExternalFlareSyncService.Draft krakatau = drafts.getFirst();
        assertThat(krakatau.title()).isEqualTo("화산 분화 · Krakatau (Indonesia)");
        assertThat(krakatau.content()).isEqualTo("새 분화 활동\n주간 보고 2026-10-15 발행\n\n출처: Smithsonian·USGS 주간 화산 활동 보고");
        assertThat(krakatau.content()).doesNotContainIgnoringCase("alert");
        assertThat(krakatau.category()).isEqualTo(FlareCategory.VOLCANO);
        assertThat(krakatau.expectedEnd()).isEqualTo(PUBLISHED.plus(DISPLAY));
    }

    @Test
    @DisplayName("본문에 날짜가 없는 보고는 발행 시각부터 기간을 센다")
    void dropsStaleReports() {
        assertThat(VolcanoReports.toDrafts(parse(FEED), PUBLISHED.plus(DISPLAY), DISPLAY)).isEmpty();
        assertThat(VolcanoReports.toDrafts(parse(FEED), PUBLISHED.plus(DISPLAY).minusSeconds(1), DISPLAY)).hasSize(2);
    }

    @Test
    @DisplayName("본문에서 가장 늦은 '일 월' 날짜를 분화 날짜로 읽는다 — 시각·범위·나열 표기, 일 없는 월은 무시")
    void readsLastActivityDate() {
        Instant published = Instant.parse("2026-12-02T08:08:07Z");
        // 2026-12-02 실제 보고 문장에서 옮겼다.
        assertThat(VolcanoReportClient.lastActivityOn("Eruptive events at 0855 and at 0954 on 23 November, and at 1426 on"
                + " 30 November, generated ash plumes that rose 1.1-1.2 km", published)).isEqualTo("2026-11-30");
        assertThat(VolcanoReportClient.lastActivityOn("reported continuing eruptive activity at Kanlaon during 24 November-2"
                + " December. Sulfur dioxide emissions ranged from 1,063 to 5,078 tonnes per day.", published))
                .isEqualTo("2026-12-02");
        assertThat(VolcanoReportClient.lastActivityOn("<p>ash plumes rose on 25, 28, and 30 November.</p>", published))
                .isEqualTo("2026-11-30");
        assertThat(VolcanoReportClient.lastActivityOn("during 23-29 November", published)).isEqualTo("2026-11-29");
        assertThat(VolcanoReportClient.lastActivityOn("minor eruptive activity continued at Ambae during November", published))
                .isNull();
        // 1월 초 보고에 나온 12월은 지난해다.
        assertThat(VolcanoReportClient.lastActivityOn("during 30 December-5 January", Instant.parse("2027-01-06T08:00:00Z")))
                .isEqualTo("2027-01-05");
        assertThat(VolcanoReportClient.lastActivityOn("on 31 December", Instant.parse("2027-01-06T08:00:00Z")))
                .isEqualTo("2026-12-31");
    }

    @Test
    @DisplayName("분화 날짜가 끝나는 때(다음 날 0시 UTC)부터 3일 뒤 내린다. 새 날짜가 없으면 다음 주기에 빠진다")
    void endsThreeDaysAfterEruptionDate() {
        VolcanoReport aira = new VolcanoReport("282080", "Aira", "Japan", false, 31.593, 130.657,
                Instant.parse("2026-12-02T08:08:07Z"), java.time.LocalDate.parse("2026-11-30"));
        Instant end = Instant.parse("2026-12-04T00:00:00Z");

        ExternalFlareSyncService.Draft draft = VolcanoReports.toDrafts(List.of(aira), end.minusSeconds(1), DISPLAY).getFirst();
        assertThat(draft.expectedEnd()).isEqualTo(end);
        assertThat(draft.content()).isEqualTo(
                "분화 계속\n마지막 확인 분화 2026-11-30(현지)\n주간 보고 2026-12-02 발행\n\n출처: Smithsonian·USGS 주간 화산 활동 보고");
        assertThat(VolcanoReports.toDrafts(List.of(aira), end, DISPLAY)).isEmpty();
    }

    @Test
    @DisplayName("DOCTYPE이 있는 응답은 읽지 않는다(외부 엔티티 공격 차단)")
    void rejectsDoctype() {
        String evil = """
                <?xml version="1.0"?>
                <!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]>
                <rss><channel><item><title>&x;</title></item></channel></rss>
                """;
        assertThatThrownBy(() -> parse(evil)).isInstanceOf(IllegalStateException.class);
    }
}
