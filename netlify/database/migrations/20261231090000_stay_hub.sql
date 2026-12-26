-- 🏕️ الملتقيات: قالب لملتقى جديد (الدفعة الأولى، الصور)، ومصاريف كل ملتقى لمعرفة النتيجة المالية
ALTER TABLE stay_events ADD COLUMN IF NOT EXISTS deposit NUMERIC(10, 3);
ALTER TABLE stay_events ADD COLUMN IF NOT EXISTS photos JSONB NOT NULL DEFAULT '[]';

-- مصاريف الملتقى: المبلغ وما دُفع منه (الباقي = متخلّد بذمّة المركز)
CREATE TABLE IF NOT EXISTS stay_expenses (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  amount NUMERIC(10, 3) NOT NULL CHECK (amount >= 0),
  paid NUMERIC(10, 3) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  date DATE,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_expenses_event ON stay_expenses (event_id);
ALTER TABLE stay_expenses ENABLE ROW LEVEL SECURITY;

-- صور مرفوعة (صور المكان والغرف لملتقى جديد): تُقدَّم من /api/stay/media/:id
CREATE TABLE IF NOT EXISTS stay_media (
  id SERIAL PRIMARY KEY,
  event_id INTEGER REFERENCES stay_events(id) ON DELETE SET NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE stay_media ENABLE ROW LEVEL SECURITY;
