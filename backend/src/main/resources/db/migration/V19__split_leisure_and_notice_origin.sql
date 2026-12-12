-- '레저/행사' 분류를 레저·행사·축제로 나누고, 출처 '축제·행사'(FESTIVAL)를 '공식 안내'(NOTICE)로 바꾼다(D-36).
-- 스키장 개장은 축제도 행사도 아니다. 그런데 출처 이름이 '축제·행사'라 필터에서 그렇게 보였다. 출처는 "운영 주체가 공식으로
-- 알린 일정"이라는 뜻이므로 그 이름으로 바꾸고, 축제·행사는 분류로 옮긴다. 분류 칸(category)은 VARCHAR라 제약을 바꿀 것이 없다.
ALTER TABLE flares DROP CONSTRAINT ck_flares_origin;
UPDATE flares SET origin = 'NOTICE' WHERE origin = 'FESTIVAL';
ALTER TABLE flares ADD CONSTRAINT ck_flares_origin CHECK (origin IN ('USER', 'PUBLIC', 'NOTICE'));

-- 파리 행사는 장소별 "오늘의 행사"라 행사로 옮긴다. 축제가 가장 많은 장소는 다음 동기화(1시간)가 축제로 바꾼다.
-- 사용자가 '레저/행사'로 남긴 플레어는 어느 쪽인지 알 수 없어 레저로 둔다.
UPDATE flares SET category = 'EVENT' WHERE source = 'PARIS_QFAP' AND category = 'LEISURE';
