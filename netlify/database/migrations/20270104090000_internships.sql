-- 🧭 التربّصات: أصحاب المشاريع يحطّو عروض (برابط عام، والإدارة توافق)، والأولياء يقدّمو مطالب لأبنائهم.
-- المركز هو الوسيط: الشركة ما تشوفش معطيات التلميذ، والإدارة هي اللي تقترح وتربط.
CREATE TABLE IF NOT EXISTS intern_offers (
  id SERIAL PRIMARY KEY,
  company TEXT NOT NULL,
  field TEXT NOT NULL,
  activity TEXT,
  city TEXT,
  address TEXT,
  contact_name TEXT,
  contact_phone TEXT NOT NULL,
  contact_email TEXT,
  places INTEGER NOT NULL DEFAULT 1,
  age_min INTEGER,
  age_max INTEGER,
  period TEXT,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'closed', 'rejected')),
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE intern_offers ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS intern_applications (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  fields JSONB NOT NULL DEFAULT '[]',
  goals TEXT,
  skills TEXT,
  availability TEXT,
  wish_offer_id INTEGER REFERENCES intern_offers(id) ON DELETE SET NULL,
  offer_id INTEGER REFERENCES intern_offers(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'proposed', 'accepted', 'done', 'declined', 'withdrawn')),
  consent BOOLEAN NOT NULL DEFAULT false,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intern_applications_student ON intern_applications (student_id);
ALTER TABLE intern_applications ENABLE ROW LEVEL SECURITY;
