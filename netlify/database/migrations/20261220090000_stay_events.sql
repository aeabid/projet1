-- 🏕️ عدّة ملتقيات: كل ملتقى له غرفه وإعداداته (التفعيل، من يراه، التواريخ)، وخلاص كل عائلة على أقساط
CREATE TABLE IF NOT EXISTS stay_events (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  venue TEXT,
  start_date DATE,
  end_date DATE,
  info TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'د.ت / الليلة',
  enabled BOOLEAN NOT NULL DEFAULT false,
  audience JSONB NOT NULL DEFAULT '["support", "program"]',
  archived BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE stay_events ENABLE ROW LEVEL SECURITY;

-- الملتقى الحالي (ديسمبر 2026) يأخذ إعدادات صفحة الحجز القديمة
INSERT INTO stay_events (title, venue, start_date, end_date, info, unit, enabled, audience)
SELECT COALESCE(s.value->>'title', 'الملتقى العائلي - ديسمبر 2026'), 'دار أوغوز', DATE '2026-12-12', DATE '2026-12-15',
       COALESCE(s.value->>'info', ''), COALESCE(s.value->>'unit', 'د.ت / الليلة'),
       COALESCE((s.value->>'enabled')::boolean, false), COALESCE(s.value->'audience', '["support", "program"]'::jsonb)
FROM (SELECT 1) x LEFT JOIN settings s ON s.key = 'stay'
WHERE NOT EXISTS (SELECT 1 FROM stay_events);

ALTER TABLE stay_rooms ADD COLUMN IF NOT EXISTS event_id INTEGER REFERENCES stay_events(id) ON DELETE CASCADE;
UPDATE stay_rooms SET event_id = (SELECT min(id) FROM stay_events) WHERE event_id IS NULL;
ALTER TABLE stay_rooms ALTER COLUMN event_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS stay_rooms_event ON stay_rooms (event_id);

-- المبلغ الجملي الذي يحدّده المشرف لكل عائلة (فارغ = سعر الليلة × عدد الليالي)
ALTER TABLE stay_bookings ADD COLUMN IF NOT EXISTS total NUMERIC(10, 3);

CREATE TABLE IF NOT EXISTS stay_payments (
  id SERIAL PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES stay_bookings(id) ON DELETE CASCADE,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL DEFAULT CURRENT_DATE,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_payments_booking ON stay_payments (booking_id);
ALTER TABLE stay_payments ENABLE ROW LEVEL SECURITY;
