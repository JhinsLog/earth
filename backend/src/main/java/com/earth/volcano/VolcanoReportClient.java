package com.earth.volcano;

import com.earth.config.VolcanoProperties;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.net.http.HttpClient;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Month;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 주간 화산 활동 보고 RSS를 받아 분화 중인 화산만 고른다. 인증키가 필요 없다.
 *
 * <p>항목 제목이 "Krakatau (Indonesia) - Report for 8 October-14 October 2026 - New Eruptive Activity" 꼴이고, 좌표는
 * {@code georss:point}("위도 경도")에 있다. 제목 끝이 분화(New/Continuing Eruptive Activity)가 아닌 항목(불안정 징후 등)은
 * 버린다 — 분화가 아닌 것을 분화로 띄우지 않는다.
 *
 * <p><b>분화 날짜.</b> 보고에는 분화 시각이 따로 적혀 있지 않고 본문 문장 안에만 있다("at 1426 on 30 November",
 * "during 24 November-2 December", "on 25, 28, and 30 November"). 본문에서 "일 월" 꼴의 날짜를 모두 찾아 가장 늦은 것을
 * 마지막 활동일로 삼는다. 연도는 없으므로 발행일의 연도로 두고, 발행일보다 뒤가 되면(12월 보고에 나온 1월 같은 경우는 없고,
 * 1월 보고에 나온 12월) 한 해 앞으로 돌린다. "during November"처럼 일이 없는 표기는 날짜로 보지 않는다.
 */
@Component
public class VolcanoReportClient {

    private static final Pattern TITLE = Pattern.compile(
            "^(.+?) \\(([^)]+)\\) - Report for .+ - (New|Continuing) Eruptive Activity$");
    private static final Pattern VOLCANO_NUMBER = Pattern.compile("vn_(\\d+)");
    private static final String MONTHS =
            "January|February|March|April|May|June|July|August|September|October|November|December";
    /** "30 November", "23-30 November", "25, 28, and 30 November". 앞의 숫자 묶음 중 가장 큰 일을 쓴다. 네 자리 시각(1426)은 걸리지 않는다. */
    private static final Pattern DAY_MONTH = Pattern.compile(
            "(?<![\\d.,])(\\d{1,2}(?:\\s*(?:,\\s*and|,|-|\u2013|and)\\s*\\d{1,2})*)\\s+(" + MONTHS + ")\\b");
    private static final Pattern DAY = Pattern.compile("\\d{1,2}");
    private static final Pattern TAG = Pattern.compile("<[^>]*>");

    private final VolcanoProperties properties;
    private final RestClient rest;

    public VolcanoReportClient(VolcanoProperties properties) {
        this.properties = properties;
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
                        .followRedirects(HttpClient.Redirect.NORMAL).build());
        factory.setReadTimeout(Duration.ofSeconds(30));
        this.rest = RestClient.builder().requestFactory(factory).build();
    }

    public List<VolcanoReport> fetch() {
        byte[] body;
        try {
            body = rest.get().uri(properties.feedUrl()).retrieve().body(byte[].class);
        } catch (RuntimeException e) {
            throw new IllegalStateException("화산 보고 요청 실패: " + e.getClass().getSimpleName() + " " + e.getMessage(), e);
        }
        return parse(body == null ? new byte[0] : body);
    }

    static List<VolcanoReport> parse(byte[] body) {
        Document doc = read(body);
        NodeList items = doc.getElementsByTagName("item");
        List<VolcanoReport> reports = new ArrayList<>();
        for (int i = 0; i < items.getLength(); i++) {
            Element item = (Element) items.item(i);
            Matcher title = TITLE.matcher(text(item, "title").strip());
            Matcher number = VOLCANO_NUMBER.matcher(text(item, "guid"));
            String[] point = text(item, "georss:point").strip().split("\\s+");
            Instant published = published(text(item, "pubDate").strip());
            if (!title.matches() || !number.find() || point.length != 2 || published == null) continue;
            try {
                double lat = Double.parseDouble(point[0]);
                double lon = Double.parseDouble(point[1]);
                if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
                reports.add(new VolcanoReport(number.group(1), title.group(1).strip(), title.group(2).strip(),
                        title.group(3).equals("New"), lat, lon, published,
                        lastActivityOn(text(item, "description"), published)));
            } catch (NumberFormatException ignored) {
                // 좌표를 읽을 수 없는 항목은 건너뛴다.
            }
        }
        return reports;
    }

    /** 본문에 나온 가장 늦은 날짜. 발행일보다 뒤인 날짜는 없으므로 그런 날짜는 앞 해로 본다. 날짜가 없으면 null. */
    static LocalDate lastActivityOn(String description, Instant publishedAt) {
        String text = TAG.matcher(description).replaceAll(" ");
        LocalDate published = publishedAt.atZone(ZoneOffset.UTC).toLocalDate();
        LocalDate latest = null;
        Matcher m = DAY_MONTH.matcher(text);
        while (m.find()) {
            Month month = Month.valueOf(m.group(2).toUpperCase(Locale.ROOT));
            Matcher days = DAY.matcher(m.group(1));
            while (days.find()) {
                LocalDate date = dateIn(published.getYear(), month, Integer.parseInt(days.group()));
                // 현지 날짜라 UTC 발행일보다 하루 앞설 수 있다. 그보다 뒤면 지난해의 날짜다.
                if (date != null && date.isAfter(published.plusDays(1))) {
                    date = dateIn(published.getYear() - 1, month, date.getDayOfMonth());
                }
                if (date != null && (latest == null || date.isAfter(latest))) latest = date;
            }
        }
        return latest;
    }

    private static LocalDate dateIn(int year, Month month, int day) {
        try {
            return LocalDate.of(year, month, day);
        } catch (DateTimeException e) {
            return null; // 31 November 같은 없는 날짜
        }
    }

    /**
     * 외부 XML이라 DOCTYPE을 아예 받지 않는다(XXE — 외부 엔티티로 서버 파일을 읽거나 내부망을 찌르는 공격 — 를 막는 OWASP 권장 설정).
     * RSS에는 DOCTYPE이 필요 없다.
     */
    private static Document read(byte[] body) {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            return factory.newDocumentBuilder().parse(new ByteArrayInputStream(body));
        } catch (Exception e) {
            throw new IllegalStateException("화산 보고 RSS를 읽을 수 없습니다: " + e.getMessage(), e);
        }
    }

    private static String text(Element item, String tag) {
        NodeList nodes = item.getElementsByTagName(tag);
        return nodes.getLength() == 0 ? "" : nodes.item(0).getTextContent();
    }

    private static Instant published(String raw) {
        try {
            return ZonedDateTime.parse(raw, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant();
        } catch (DateTimeParseException e) {
            return null;
        }
    }
}
