-- 🗓️ الملتقى العائلي: جدول الأعمال، المشاركون حسب المجموعات (أولياء، +12 ذكور/إناث، 9-12، 6-9، دون 6)، والتصويت
-- show_sections: ما يظهر للمشاركين (agenda / groups / polls) يختاره المشرف
ALTER TABLE stay_events ADD COLUMN IF NOT EXISTS show_sections JSONB NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS stay_agenda (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  start_time TEXT,
  end_time TEXT,
  title TEXT NOT NULL,
  place TEXT,
  note TEXT,
  groups JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_agenda_event ON stay_agenda (event_id, day, start_time);
CREATE TABLE IF NOT EXISTS stay_members (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  booking_id INTEGER REFERENCES stay_bookings(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  category TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_members_event ON stay_members (event_id);
CREATE TABLE IF NOT EXISTS stay_polls (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]',
  open BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS stay_votes (
  poll_id INTEGER NOT NULL REFERENCES stay_polls(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id)
);
