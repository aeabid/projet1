-- غيابات مؤطّري البرنامج التربوي: يوم كامل، للتسجيل والمتابعة فقط (لا تنقص من الأجرة الشهرية)
CREATE TABLE IF NOT EXISTS program_staff_absences (
  id SERIAL PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (staff_id, date)
);
CREATE INDEX IF NOT EXISTS program_staff_absences_date_idx ON program_staff_absences (date);
ALTER TABLE program_staff_absences ENABLE ROW LEVEL SECURITY;
