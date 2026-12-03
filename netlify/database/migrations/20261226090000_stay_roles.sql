-- 🧭 الملتقى العائلي: المسؤوليات (شخص + هاتفه + الدور الموكول إليه، ويوم اختياري) ليتواصل معه الفريق
CREATE TABLE IF NOT EXISTS stay_roles (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL,
  day DATE,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_roles_event ON stay_roles (event_id);
