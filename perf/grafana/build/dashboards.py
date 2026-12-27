"""성능 테스트 Grafana 화면 생성기. 손으로 JSON을 고치지 않고 이 파일을 고친 뒤 다시 만든다.

    python3 perf/grafana/build/dashboards.py

결과는 perf/grafana/dashboards/*.json (Grafana가 읽는 원본).
"""
import json
import pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "dashboards"
DS = {"type": "prometheus", "uid": "prometheus"}
RUN = 'run!=""'
TID = 'run=~"$run"'


def target(expr, legend="", ref="A", instant=False, fmt=None):
    t = {"datasource": DS, "expr": expr, "legendFormat": legend, "refId": ref}
    if instant:
        t["instant"] = True
        t["range"] = False
    if fmt:
        t["format"] = fmt
    return t


def ts(title, targets, x, y, w=12, h=8, unit="short", desc="", stack=False, min0=True):
    p = {
        "type": "timeseries", "title": title, "description": desc, "datasource": DS,
        "gridPos": {"x": x, "y": y, "w": w, "h": h},
        "targets": [target(e, l, chr(65 + i)) for i, (e, l) in enumerate(targets)],
        "fieldConfig": {"defaults": {"unit": unit, "custom": {"lineWidth": 2, "fillOpacity": 8, "showPoints": "never",
                                                               "spanNulls": True,
                                                               "stacking": {"mode": "normal" if stack else "none"}}},
                        "overrides": []},
        "options": {"legend": {"displayMode": "list", "placement": "bottom"}, "tooltip": {"mode": "multi"}},
    }
    if min0:
        p["fieldConfig"]["defaults"]["min"] = 0
    return p


def stat(title, expr, x, y, w=6, h=4, unit="short", desc="", thresholds=None, decimals=None):
    d = {"unit": unit, "thresholds": {"mode": "absolute", "steps": thresholds or [{"color": "blue", "value": None}]}}
    if decimals is not None:
        d["decimals"] = decimals
    return {
        "type": "stat", "title": title, "description": desc, "datasource": DS,
        "gridPos": {"x": x, "y": y, "w": w, "h": h},
        "targets": [target(expr, instant=True)],
        "fieldConfig": {"defaults": d, "overrides": []},
        "options": {"reduceOptions": {"calcs": ["lastNotNull"]}, "colorMode": "value", "graphMode": "none",
                    "textMode": "value"},
    }


def row(title, y):
    return {"type": "row", "title": title, "collapsed": False, "gridPos": {"x": 0, "y": y, "w": 24, "h": 1}, "panels": []}


def run_var(metric):
    # 회차 이름표(run)는 run.sh가 붙인다. 이름표가 없는 옛 회차(측정 방법을 고치기 전)는 고를 수 없다.
    return {
        "name": "run", "label": "회차", "type": "query", "datasource": DS,
        "query": {"query": f"label_values({metric}, run)", "refId": "q"},
        "definition": f"label_values({metric}, run)",
        "refresh": 2, "sort": 2, "multi": True, "includeAll": True, "allValue": ".*",
        "current": {"text": "All", "value": "$__all"},
    }


def dashboard(uid, title, panels, variables=(), desc="", time_from="now-30m"):
    return {
        "uid": uid, "title": title, "description": desc, "tags": ["perf"], "editable": False,
        "schemaVersion": 41, "refresh": "5s", "time": {"from": time_from, "to": "now"},
        "timepicker": {"refresh_intervals": ["5s", "10s", "30s", "1m"]},
        "templating": {"list": list(variables)},
        "links": [{"title": "성능 테스트", "type": "dashboards", "tags": ["perf"], "asDropdown": True}],
        "panels": panels,
    }


# 서버 쪽 공통 패널. 측정 대상(백엔드) 안에서 무엇이 먼저 차는지 본다.
def server_panels(y):
    return [
        row("서버 (측정 대상 백엔드 · 0·1번 코어 · 메모리 1.5GB)", y),
        ts("백엔드 CPU (코어 2개 기준)", [('process_cpu_usage{job="earth-backend"}', "CPU")], 0, y + 1, w=8,
           unit="percentunit", desc="JVM 프로세스가 쓰는 CPU. 1이면 할당된 코어 2개를 모두 쓴 것이다."),
        ts("JVM 힙", [('sum(jvm_memory_used_bytes{job="earth-backend",area="heap"})', "사용"),
                    ('sum(jvm_memory_max_bytes{job="earth-backend",area="heap"} > 0)', "상한")], 8, y + 1, w=8,
           unit="bytes", desc="사용이 상한에 붙으면 GC가 쉬지 않고 돌다 OutOfMemoryError로 간다."),
        ts("GC 정지 (초당 정지한 시간)", [('sum by (gc) (rate(jvm_gc_pause_seconds_sum{job="earth-backend"}[30s]))', "{{gc}}")],
           16, y + 1, w=8, unit="s", desc="1초 중 GC로 멈춘 시간. 0.1이면 10%를 멈춰 있었다."),
    ]


# ── 개요 ──────────────────────────────────────────────────────────────────────
OVERVIEW_TEXT = """
### 성능 테스트

운영과 같은 백엔드 이미지를 **격리된 스택**(별도 DB·Redis, 메모리 1.5GB, CPU 0·1번 코어)으로 띄우고, 부하 발생기(k6)는 2·3번 코어에서 돈다.
실행은 서버에서 `perf/run.sh`, 방법과 결과 기록은 저장소의 `perf/README.md`.

| 종류 | 무엇을 보나 | 예 |
| --- | --- | --- |
| **부하** load | 예상 사용량에서 목표(p95)를 지키는가 | 동시 접속 1000명 · 초당 5건 |
| **스트레스** stress | 예상을 넘으면 어떻게 무너지는가 | 동시 접속 4000명 · 초당 20건 |
| **한계점** breakpoint | 어디까지 버티는가(단계적으로 올림) | 동시 접속 500→4000명 |
| **지속** soak | 몇 시간 유지하면 새는 것이 있는가 | 1000명 · 2시간 |
| **급증** spike | 순간 몰림을 견디는가 | 0→3000명 즉시 |

테스트별 화면은 위의 **성능 테스트** 메뉴(또는 아래 목록). 서버 내부는 **Earth 백엔드**(운영 화면과 같은 구성).
"""

overview = dashboard(
    "perf-overview", "성능 테스트 개요",
    [
        {"type": "text", "title": "", "gridPos": {"x": 0, "y": 0, "w": 16, "h": 11},
         "options": {"mode": "markdown", "content": OVERVIEW_TEXT}},
        {"type": "text", "title": "테스트별 화면", "gridPos": {"x": 16, "y": 0, "w": 8, "h": 7},
         "options": {"mode": "markdown", "content": (
             "- [실시간 전파 (플레어 → 동시 접속자)](/d/perf-fanout)\n"
             "- [플레어 등록 (데이터 양에 따른 응답 시간)](/d/perf-create)\n"
             "- [Earth 백엔드 (서버 상세)](/d/earth-backend)\n")}},
        stat("지금 도는 부하 발생기(VU)", "sum(k6_vus) or vector(0)", 16, 7, w=4, h=4,
             desc="0이 아니면 측정 중이다."),
        stat("측정 대상 백엔드", 'max(up{job="earth-backend"}) or vector(0)', 20, 7, w=4, h=4,
             thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}],
             desc="1이면 떠 있다. run.sh down 뒤에는 0이 정상이다."),
        {"type": "table", "title": "회차 목록 (화면의 시간 범위 안 · 최근 회차가 위)", "datasource": DS,
         "description": "전파 지연: 플레어 등록 요청부터 다른 접속자 화면에 도착하기까지(p95). 전달률: 받아야 할 메시지 중 실제로 받은 비율. 등록 응답: 플레어 등록 API 응답 시간(p95).",
         "gridPos": {"x": 0, "y": 11, "w": 24, "h": 10},
         "targets": [
             target(f'max by (run, test, kind, users, rate, region_subs) (max_over_time(k6_vus{{{RUN}}}[$__range]))',
                    ref="A", instant=True, fmt="table"),
             target(f'histogram_quantile(0.95, sum by (run) (increase(k6_fanout_latency_seconds{{{RUN}}}[$__range])))',
                    ref="B", instant=True, fmt="table"),
             target(f'sum by (run) (max_over_time(k6_flares_received_total{{{RUN}}}[$__range])) / '
                    f'(sum by (run) (max_over_time(k6_flares_sent_total{{{RUN}}}[$__range])) * '
                    f'sum by (run) (max_over_time(k6_stomp_connected_total{{{RUN}}}[$__range])))',
                    ref="C", instant=True, fmt="table"),
             target(f'histogram_quantile(0.95, sum by (run) (increase(k6_http_req_duration_seconds{{{RUN},name="create"}}[$__range])))',
                    ref="D", instant=True, fmt="table"),
         ],
         "transformations": [
             {"id": "merge", "options": {}},
             {"id": "organize", "options": {
                 "excludeByName": {"Time": True, "Value #A": True},
                 "indexByName": {"run": 0, "test": 1, "kind": 2, "users": 3, "rate": 4, "region_subs": 5,
                                 "Value #B": 6, "Value #C": 7, "Value #D": 8},
                 "renameByName": {"run": "회차", "test": "테스트", "kind": "종류", "users": "동시 접속자",
                                  "rate": "초당 등록", "region_subs": "지역 구독",
                                  "Value #B": "전파 지연 p95", "Value #C": "전달률", "Value #D": "등록 응답 p95"}}},
             {"id": "sortBy", "options": {"sort": [{"field": "회차", "desc": True}]}},
         ],
         "fieldConfig": {"defaults": {"custom": {"align": "auto"}}, "overrides": [
             {"matcher": {"id": "byName", "options": "회차"}, "properties": [{"id": "custom.width", "value": 330}]},
             {"matcher": {"id": "byRegexp", "options": "전파 지연 p95|등록 응답 p95"},
              "properties": [{"id": "unit", "value": "s"}, {"id": "decimals", "value": 2},
                             {"id": "custom.cellOptions", "value": {"type": "color-text"}},
                             {"id": "thresholds", "value": {"mode": "absolute", "steps": [
                                 {"color": "green", "value": None}, {"color": "orange", "value": 0.5},
                                 {"color": "red", "value": 2}]}}]},
             {"matcher": {"id": "byName", "options": "전달률"},
              "properties": [{"id": "unit", "value": "percentunit"}, {"id": "decimals", "value": 1},
                             {"id": "custom.cellOptions", "value": {"type": "color-text"}},
                             {"id": "thresholds", "value": {"mode": "absolute", "steps": [
                                 {"color": "red", "value": None}, {"color": "orange", "value": 0.99},
                                 {"color": "green", "value": 0.999}]}}]},
         ]},
         "options": {"showHeader": True, "cellHeight": "sm"}},
    ],
    desc="성능 테스트 전체. 종류 설명, 회차 목록, 테스트별 화면으로 가는 길.", time_from="now-24h",
)

# ── 실시간 전파 ──────────────────────────────────────────────────────────────
lat = lambda q: f'histogram_quantile({q}, sum(rate(k6_fanout_latency_seconds{{{TID}}}[10s])))'
fanout = dashboard(
    "perf-fanout", "실시간 전파 (플레어 → 동시 접속자)",
    [
        row("부하 발생기가 본 것 (k6)", 0),
        stat("동시 접속자", f"sum(k6_stomp_connected_total{{{TID}}})", 0, 1, w=4),
        stat("보낸 플레어", f"sum(k6_flares_sent_total{{{TID}}})", 4, 1, w=4),
        stat("받은 메시지", f"sum(k6_flares_received_total{{{TID}}})", 8, 1, w=4),
        stat("전달률", f"sum(k6_flares_received_total{{{TID}}}) / (sum(k6_flares_sent_total{{{TID}}}) * sum(k6_stomp_connected_total{{{TID}}}))",
             12, 1, w=4, unit="percentunit", decimals=1,
             thresholds=[{"color": "red", "value": None}, {"color": "orange", "value": 0.99}, {"color": "green", "value": 0.999}],
             desc="받은 메시지 ÷ (보낸 플레어 × 동시 접속자). 측정 도중에는 아직 도착 전인 것이 있어 조금 낮게 보인다."),
        stat("전파 지연 p95 (최근 10초)", lat(0.95), 16, 1, w=4, unit="s", decimals=3,
             thresholds=[{"color": "green", "value": None}, {"color": "orange", "value": 0.5}, {"color": "red", "value": 2}]),
        stat("등록 응답 p95 (최근 10초)",
             f'histogram_quantile(0.95, sum(rate(k6_http_req_duration_seconds{{{TID},name="create"}}[10s])))',
             20, 1, w=4, unit="s", decimals=3),
        ts("전파 지연 (등록 요청 → 다른 사람 화면 도착)", [(lat(0.5), "p50"), (lat(0.95), "p95"), (lat(0.99), "p99")],
           0, 5, unit="s",
           desc="제목에 넣은 등록 직전 시각과 받은 시각의 차이. HTTP 처리·커밋·Redis pub/sub·STOMP 전송 대기가 모두 들어 있다."),
        ts("초당 메시지", [(f"sum(rate(k6_flares_received_total{{{TID}}}[10s]))", "접속자가 받은 수"),
                       (f"sum(rate(k6_flares_sent_total{{{TID}}}[10s])) * sum(k6_stomp_connected_total{{{TID}}})", "받아야 할 수")],
           12, 5, desc="두 선이 벌어지면 서버가 내보내는 속도가 못 따라가는 것이다."),
        row("서버가 본 것 (측정 대상 백엔드)", 13),
        ts("STOMP 송신 대기열", [('executor_queued_tasks{job="earth-backend",name="clientOutboundChannelExecutor"}', "대기 중인 메시지")],
           0, 14, desc="접속자에게 아직 내보내지 못한 메시지 수. 상한이 없는 큐라, 계속 늘면 힙을 채우고 OutOfMemoryError로 이어진다(2026-12-14 측정)."),
        ts("등록 응답 시간 (서버 측 · POST /api/flares)",
           [('histogram_quantile(0.95, sum by (le) (rate(http_server_requests_seconds_bucket{job="earth-backend",uri="/api/flares",method="POST"}[30s])))', "p95"),
            ('histogram_quantile(0.5, sum by (le) (rate(http_server_requests_seconds_bucket{job="earth-backend",uri="/api/flares",method="POST"}[30s])))', "p50")],
           12, 14, unit="s"),
        *server_panels(22),
    ],
    variables=[run_var("k6_flares_sent_total")],
    desc="지도를 연 동시 접속자 SUBS명(각자 실시간 피드 /topic/flares를 받는 중)에게, 초당 RATE개 플레어를 등록해 전파한다. run.sh fanout",
)

# ── 플레어 등록 ──────────────────────────────────────────────────────────────
cq = lambda q: f'histogram_quantile({q}, sum(rate(k6_http_req_duration_seconds{{{TID},name="create"}}[10s])))'
create = dashboard(
    "perf-create", "플레어 등록 (데이터 양에 따른 응답 시간)",
    [
        row("부하 발생기가 본 것 (k6)", 0),
        stat("등록 p95 (최근 10초)", cq(0.95), 0, 1, w=8, unit="s", decimals=3),
        stat("초당 등록", f'sum(rate(k6_http_reqs_total{{{TID},name="create"}}[10s]))', 8, 1, w=8, decimals=1,
             desc="지역 구독 수(측정 조건)는 회차 이름의 sub 뒤 숫자다(예: create-r5-sub10000-...)."),
        stat("실패율", f"avg(k6_create_failed_rate{{{TID}}})", 16, 1, w=8, unit="percentunit", decimals=2,
             thresholds=[{"color": "green", "value": None}, {"color": "red", "value": 0.001}]),
        ts("등록 응답 시간", [(cq(0.5), "p50"), (cq(0.95), "p95"), (cq(0.99), "p99")], 0, 5, unit="s",
           desc="등록 한도 검사(사용자 행 잠금 + COUNT) → 국가 판정(PostGIS) → 저장 → 커밋 뒤 전파·지역 구독 알림까지."),
        ts("DB 커넥션 풀", [('sum(hikaricp_connections_active{job="earth-backend"})', "사용 중"),
                         ('sum(hikaricp_connections_pending{job="earth-backend"})', "대기")], 12, 5,
           desc="대기가 생기면 DB 커넥션이 병목이다."),
        *server_panels(13),
    ],
    variables=[run_var("k6_create_failed_rate")],
    desc="접속자 없이 등록만 초당 RATE개. 지역 구독 수(seed)를 바꿔 가며 같은 조건으로 잰다. run.sh seed → run.sh create",
)

for d in (overview, fanout, create):
    (OUT / f"{d['uid']}.json").write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", d["uid"])
