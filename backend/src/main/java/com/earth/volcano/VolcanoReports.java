package com.earth.volcano;

import com.earth.domain.flare.FlareCategory;
import com.earth.quake.QuakeSources;
import com.earth.service.ExternalFlareSyncService;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

/**
 * 주간 화산 보고 → 공공 정보 플레어 초안(D-23).
 *
 * <ul>
 *   <li><b>한반도 인근은 쓰지 않는다.</b> 화산도 기상청 우선 원칙의 대상이다. 지진과 같은 구역({@link QuakeSources#nearKorea})
 *       안의 화산은 버린다. 우리는 기상청 화산 정보를 받지 않으므로 그 구역은 비워 둔다</li>
 *   <li><b>분화 날짜부터 {@code displayFor} 동안만 띄운다(D-33).</b> 화산은 언제·어디서 분화했는지가 중요하고, 그 뒤의 경과는
 *       중요하지 않다. 보고에 분화 시각이 없으므로 본문에 나온 가장 늦은 날짜({@link VolcanoReport#lastActivityOn})를 분화
 *       날짜로 삼는다. 현지 날짜라 그날이 언제 끝나는지 모르므로 다음 날 0시(UTC)부터 센다. 날짜가 없는 보고("during
 *       November")는 발행일을 쓴다. 다음 보고에 더 늦은 날짜가 있으면 그만큼 다시 늘어나고, 없으면 조용히 내려간다</li>
 *   <li>보고 본문(경보 단계·대피 권고)은 옮기지 않는다. 예보·특보는 다루지 않는다</li>
 * </ul>
 */
public final class VolcanoReports {

    public static final String SOURCE = "SI_GVP_WVAR";
    public static final ExternalFlareSyncService.SystemAccount ACCOUNT =
            new ExternalFlareSyncService.SystemAccount("si-gvp-wvar", "Smithsonian·USGS 화산 보고");
    static final String ATTRIBUTION = "Smithsonian·USGS 주간 화산 활동 보고";
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneId.of("Asia/Seoul"));

    private VolcanoReports() {
    }

    public static List<ExternalFlareSyncService.Draft> toDrafts(List<VolcanoReport> reports, Instant now, Duration displayFor) {
        List<ExternalFlareSyncService.Draft> drafts = new ArrayList<>();
        for (VolcanoReport r : reports) {
            if (QuakeSources.nearKorea(r.latitude(), r.longitude())) continue;
            Instant end = eruptedBy(r).plus(displayFor);
            if (!end.isAfter(now)) continue;
            drafts.add(new ExternalFlareSyncService.Draft(r.volcanoNumber(), title(r), content(r), FlareCategory.VOLCANO,
                    r.latitude(), r.longitude(), end));
        }
        return drafts;
    }

    /** 분화가 늦어도 이때까지는 있었다는 시각. 날짜만 알므로 그날이 끝나는 때(다음 날 0시 UTC)로 둔다. */
    static Instant eruptedBy(VolcanoReport r) {
        return r.lastActivityOn() == null
                ? r.publishedAt()
                : r.lastActivityOn().plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant();
    }

    static String title(VolcanoReport r) {
        String title = "화산 분화 · " + r.name() + " (" + r.country() + ")";
        return title.length() <= 80 ? title : title.substring(0, 80);
    }

    static String content(VolcanoReport r) {
        return (r.newActivity() ? "새 분화 활동" : "분화 계속") + "\n"
                + (r.lastActivityOn() == null ? "" : "마지막 확인 분화 " + r.lastActivityOn() + "(현지)\n")
                + "주간 보고 " + DATE.format(r.publishedAt()) + " 발행\n\n"
                + "출처: " + ATTRIBUTION;
    }
}
