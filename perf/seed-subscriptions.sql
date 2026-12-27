-- 지역 구독을 :n 개로 맞춘다(부하 테스트 DB 전용). 측정 계정 하나가 전 세계 무작위 지점(반경 5km)을 구독한다.
-- 한국 밖이 대부분이라 측정 중 등록과 거의 겹치지 않는다 — 알림 생성 비용이 아니라 "구독을 훑는 비용"만 남긴다.
-- 계정은 run.sh가 개발용 로그인으로 먼저 만든다(사용자 행의 필수 열을 여기서 따라 적지 않으려고).
--   N=10000 ./run.sh seed

DELETE FROM region_subscriptions
WHERE user_id = (SELECT id FROM users WHERE provider_id = 'dev:lt-subowner');

INSERT INTO region_subscriptions (user_id, label, latitude, longitude, radius_km)
SELECT u.id, 'lt-' || g, -60 + random() * 130, -180 + random() * 360, 5
FROM users u, generate_series(1, :n) g
WHERE u.provider_id = 'dev:lt-subowner';

SELECT count(*) AS subscriptions FROM region_subscriptions;
