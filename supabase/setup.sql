-- =====================================================================
-- إعداد قاعدة بيانات فيد على Supabase (يُنفَّذ مرة واحدة في SQL Editor)
-- 1) حذف تطبيق سابق غير مستعمل (كل جداوله فارغة: 0 سطر، 0 مستعمل)
-- 2) إنشاء كل جداول فيد
-- =====================================================================

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TABLE IF EXISTS public.message_likes, public.message_reads, public.messages, public.poll_votes, public.polls,
  public.student_badges, public.badges, public.completions, public.tasks, public.materials, public.announcements,
  public.about_sections, public.app_settings, public.user_roles, public.groups, public.profiles CASCADE;
DROP FUNCTION IF EXISTS public.get_admin_id, public.guard_child_profile_insert, public.handle_new_user, public.has_role,
  public.is_approved, public.list_badge_awards, public.list_groups, public.owns_student,
  public.prevent_profile_privilege_escalation, public.sync_profile_points CASCADE;
DROP TYPE IF EXISTS public.app_role, public.approval_status, public.task_type CASCADE;

-- ===== 20261017120000_init.sql =====
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'parent')),
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- levels NULL = المادة تُدرّس في كل المستويات
CREATE TABLE subjects (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  levels TEXT[]
);

CREATE TABLE teacher_subjects (
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY (teacher_id, subject_id)
);

CREATE TABLE students (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  level TEXT NOT NULL,
  group_name TEXT,
  birth_date DATE,
  parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX students_parent_idx ON students (parent_id);

CREATE TABLE absences (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  justified BOOLEAN NOT NULL DEFAULT false,
  reason TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX absences_student_idx ON absences (student_id);

-- subject_id NULL = ملاحظة من الإدارة
CREATE TABLE notes (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('behavior', 'level', 'general')),
  rating TEXT CHECK (rating IN ('excellent', 'good', 'average', 'weak')),
  content TEXT NOT NULL,
  date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notes_student_idx ON notes (student_id);

INSERT INTO subjects (name, levels) VALUES
  ('العربية', NULL),
  ('الفرنسية', NULL),
  ('الإنجليزية', NULL),
  ('الرياضيات', NULL),
  ('علوم الحياة والأرض', ARRAY['9']);

-- ===== 20261018090000_student_details.sql =====
ALTER TABLE students ADD COLUMN city TEXT;
ALTER TABLE students ADD COLUMN school TEXT;
-- ملاحظات التسجيل (مثال: المواد التي لا يدرسها التلميذ)
ALTER TABLE students ADD COLUMN remarks TEXT;

-- ===== 20261018120000_enrollment_finance.sql =====
ALTER TABLE students ADD COLUMN address TEXT;
-- صورة التلميذ (JPEG مصغّرة بصيغة data URL)
ALTER TABLE students ADD COLUMN photo TEXT;
ALTER TABLE students ADD COLUMN photo_version INTEGER NOT NULL DEFAULT 0;
-- pack = مسجّل في كل مواد مستواه
ALTER TABLE students ADD COLUMN pack BOOLEAN NOT NULL DEFAULT false;
-- المبلغ الشهري المتفق عليه (د.ت) وأول شهر يُحتسب (YYYY-MM)
ALTER TABLE students ADD COLUMN monthly_fee NUMERIC(10, 3);
ALTER TABLE students ADD COLUMN billing_start TEXT;

CREATE TABLE student_subjects (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY (student_id, subject_id)
);

CREATE TABLE payments (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  method TEXT,
  note TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_student_idx ON payments (student_id);

-- ===== 20261018150000_status_tasks_registration.sql =====
-- حالة التلميذ: يدرس / في الانتظار / خرج / متوقف
ALTER TABLE students ADD COLUMN status TEXT NOT NULL DEFAULT 'studying'
  CHECK (status IN ('studying', 'waiting', 'left', 'stopped'));
-- تاريخ بداية الدراسة (للحساب بالـ prorata) وتاريخ الخروج أو التوقف
ALTER TABLE students ADD COLUMN start_date DATE;
ALTER TABLE students ADD COLUMN end_date DATE;
-- تلميذ يدرس مجانًا
ALTER TABLE students ADD COLUMN free BOOLEAN NOT NULL DEFAULT false;
UPDATE students SET start_date = (billing_start || '-01')::date WHERE billing_start IS NOT NULL;

-- بطاقة التعريف الوطنية للولي
ALTER TABLE users ADD COLUMN cin TEXT;
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN address TEXT;
CREATE UNIQUE INDEX users_cin_key ON users (cin) WHERE cin IS NOT NULL;

-- مهام عامة يحددها المعلم لكل القسم (مستوى + مادة)
CREATE TABLE tasks (
  id SERIAL PRIMARY KEY,
  level TEXT NOT NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  due_date DATE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tasks_level_idx ON tasks (level);

-- ===== 20261019090000_timetable.sql =====
-- جدول الأوقات: حصص أسبوعية لكل مستوى (day: 1 = الإثنين ... 7 = الأحد)
CREATE TABLE timetable (
  id SERIAL PRIMARY KEY,
  level TEXT NOT NULL,
  group_name TEXT,
  day SMALLINT NOT NULL CHECK (day BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  room TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (start_time < end_time)
);
CREATE INDEX timetable_level_idx ON timetable (level);
CREATE INDEX timetable_teacher_idx ON timetable (teacher_id);

-- ===== 20261019120000_whatsapp_groups.sql =====
-- مجموعات واتساب: مجموعة لكل مستوى (وفوج اختياري) مع رابط الدعوة
CREATE TABLE whatsapp_groups (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  level TEXT,
  group_name TEXT,
  invite_link TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== 20261019150000_teacher_payroll.sql =====
-- معلوم الساعة لكل معلم (د.ت)
ALTER TABLE users ADD COLUMN hourly_rate NUMERIC(10, 3);

-- تاريخ صلوحية كل حصة في الجدول حتى لا يتغيّر حساب الأشهر الماضية عند تعديل الجدول
-- valid_to حصريّ: الحصة تُحتسب في التواريخ valid_from <= d < valid_to
ALTER TABLE timetable ADD COLUMN valid_from DATE;
ALTER TABLE timetable ADD COLUMN valid_to DATE;
UPDATE timetable SET valid_from = created_at::date;
ALTER TABLE timetable ALTER COLUMN valid_from SET NOT NULL;
ALTER TABLE timetable ALTER COLUMN valid_from SET DEFAULT current_date;

-- تعديلات الإدارة على ساعات المعلم:
--  timetable_id محدّد: تعديل حصة مبرمجة في تاريخ معيّن (hours = 0 تعني غياب / حذف)
--  timetable_id فارغ: حصة إضافية
CREATE TABLE teacher_hour_adjustments (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  timetable_id INTEGER REFERENCES timetable(id) ON DELETE CASCADE,
  hours NUMERIC(5, 2) NOT NULL CHECK (hours >= 0 AND hours <= 24),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX teacher_hour_adjustments_slot_key
  ON teacher_hour_adjustments (teacher_id, date, timetable_id) WHERE timetable_id IS NOT NULL;

-- ما دُفع للمعلم: كامل المبلغ أو تسبقة
CREATE TABLE teacher_payments (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL DEFAULT 'full' CHECK (kind IN ('full', 'advance')),
  paid_on DATE NOT NULL,
  method TEXT,
  note TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX teacher_payments_teacher_idx ON teacher_payments (teacher_id);

-- ===== 20261020090000_programs_courses_finance.sql =====
-- ===== البرنامج التربوي السنوي (سبتمبر → ماي): أقسام حسب الأعمار، تديره الإدارة فقط =====
CREATE TABLE program_classes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  age_range TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE program_children (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  birth_date DATE,
  class_id INTEGER REFERENCES program_classes(id) ON DELETE SET NULL,
  guardian_name TEXT,
  guardian_phone TEXT,
  monthly_fee NUMERIC(10, 3),
  start_date DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  end_date DATE,
  free BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE program_payments (
  id SERIAL PRIMARY KEY,
  child_id INTEGER NOT NULL REFERENCES program_children(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  method TEXT,
  note TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX program_payments_child_idx ON program_payments (child_id);

-- ===== الدورات (العطل، الصيف، مجموعات) =====
CREATE TABLE courses (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'holiday' CHECK (kind IN ('holiday', 'summer', 'other')),
  start_date DATE,
  end_date DATE,
  price NUMERIC(10, 3),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE course_participants (
  id SERIAL PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
  fee NUMERIC(10, 3),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE course_payments (
  id SERIAL PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES course_participants(id) ON DELETE CASCADE,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  method TEXT,
  note TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== الإطار (أجور شهرية: مربّون، عملة، ...) =====
CREATE TABLE staff (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  activity TEXT NOT NULL CHECK (activity IN ('support', 'program', 'courses', 'general')),
  role TEXT,
  monthly_salary NUMERIC(10, 3),
  phone TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== دفتر المداخيل والمصاريف الأخرى =====
CREATE TABLE ledger_entries (
  id SERIAL PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  activity TEXT NOT NULL CHECK (activity IN ('support', 'program', 'courses', 'general')),
  category TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  date DATE NOT NULL,
  description TEXT,
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  salary_month TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_date_idx ON ledger_entries (date);
CREATE UNIQUE INDEX ledger_salary_key ON ledger_entries (staff_id, salary_month) WHERE staff_id IS NOT NULL AND salary_month IS NOT NULL;

-- ===== 20261021090000_center_management.sql =====
-- ===== التعريفات والتخفيضات =====
ALTER TABLE students ADD COLUMN discount NUMERIC(10, 3);
ALTER TABLE students ADD COLUMN discount_reason TEXT;
ALTER TABLE program_children ADD COLUMN discount NUMERIC(10, 3);
ALTER TABLE program_children ADD COLUMN discount_reason TEXT;
ALTER TABLE program_classes ADD COLUMN default_fee NUMERIC(10, 3);
ALTER TABLE course_participants ADD COLUMN discount NUMERIC(10, 3);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- ===== الوصولات: رقم تسلسلي واحد لكل الخلاصات =====
CREATE SEQUENCE receipt_seq;
ALTER TABLE payments ADD COLUMN receipt_no INTEGER;
ALTER TABLE program_payments ADD COLUMN receipt_no INTEGER;
ALTER TABLE course_payments ADD COLUMN receipt_no INTEGER;
UPDATE payments SET receipt_no = nextval('receipt_seq') WHERE receipt_no IS NULL;
UPDATE program_payments SET receipt_no = nextval('receipt_seq') WHERE receipt_no IS NULL;
UPDATE course_payments SET receipt_no = nextval('receipt_seq') WHERE receipt_no IS NULL;
ALTER TABLE payments ALTER COLUMN receipt_no SET DEFAULT nextval('receipt_seq');
ALTER TABLE program_payments ALTER COLUMN receipt_no SET DEFAULT nextval('receipt_seq');
ALTER TABLE course_payments ALTER COLUMN receipt_no SET DEFAULT nextval('receipt_seq');

-- ===== الأنشطة والرحلات والمخيمات (نفس نظام الدورات) =====
ALTER TABLE courses DROP CONSTRAINT courses_kind_check;
ALTER TABLE courses ADD CONSTRAINT courses_kind_check
  CHECK (kind IN ('holiday', 'summer', 'other', 'activity', 'trip', 'camp'));
ALTER TABLE courses ADD COLUMN place TEXT;
ALTER TABLE courses ADD COLUMN capacity INTEGER;
ALTER TABLE courses ADD COLUMN status TEXT NOT NULL DEFAULT 'planned'
  CHECK (status IN ('planned', 'done', 'cancelled'));

-- ===== الاجتماعات والقرارات =====
CREATE TABLE meetings (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  date DATE NOT NULL,
  attendees TEXT,
  agenda TEXT,
  minutes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE decisions (
  id SERIAL PRIMARY KEY,
  meeting_id INTEGER REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  owner TEXT,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== مهام الإدارة والمشاكل =====
CREATE TABLE center_tasks (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'problem')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  assignee_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assignee_name TEXT,
  due_date DATE,
  decision_id INTEGER REFERENCES decisions(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ
);
CREATE INDEX center_tasks_status_idx ON center_tasks (status);

-- ===== 20261026090000_row_level_security.sql =====
-- Supabase يفتح جداول المخطط public عبر الـ API بمفتاح عمومي: نُغلقها كلها بـ RLS دون أي سياسة.
-- الخادم يتصل بصاحب الجداول، فلا يتأثّر. كل جدول جديد يجب أن يُغلق بنفس الطريقة.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;


-- ===== 20261027090000_program_families.sql =====
-- ===== البرنامج التربوي: حسابات الأولياء، نفس الطفل في الدعم والتربوي، المنشط =====
ALTER TABLE program_children ADD COLUMN parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- الطفل نفسه مسجّل في دروس الدعم: شخص واحد (الولي من ملف الدعم، ومعلوم تسجيل سنوي واحد)
ALTER TABLE program_children ADD COLUMN student_id INTEGER REFERENCES students(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX program_children_student_key ON program_children (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX program_children_parent_idx ON program_children (parent_id);
-- المنشط: حساب معلم يسجّل الحضور والملاحظات لقسمه
ALTER TABLE program_classes ADD COLUMN teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE program_absences (
  id SERIAL PRIMARY KEY,
  child_id INTEGER NOT NULL REFERENCES program_children(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  justified BOOLEAN NOT NULL DEFAULT false,
  reason TEXT,
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (child_id, date)
);

-- المستوى، متابعة المحتوى، السلوك
CREATE TABLE program_notes (
  id SERIAL PRIMARY KEY,
  child_id INTEGER NOT NULL REFERENCES program_children(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('level', 'content', 'behavior', 'general')),
  rating TEXT CHECK (rating IN ('excellent', 'good', 'average', 'weak')),
  content TEXT NOT NULL,
  date DATE NOT NULL,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX program_notes_child_idx ON program_notes (child_id);

-- ===== معلوم التسجيل السنوي: مرة واحدة لكل طفل في السنة الدراسية، مهما كان عدد البرامج =====
CREATE TABLE registration_payments (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  child_id INTEGER REFERENCES program_children(id) ON DELETE CASCADE,
  school_year TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  method TEXT,
  note TEXT,
  receipt_no INTEGER DEFAULT nextval('receipt_seq'),
  recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((student_id IS NULL) <> (child_id IS NULL))
);
CREATE INDEX registration_payments_student_idx ON registration_payments (student_id);
CREATE INDEX registration_payments_child_idx ON registration_payments (child_id);

-- الجداول الجديدة مغلقة كبقية الجداول (التطبيق يتصل كصاحب الجداول)
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user
    AND tablename IN ('program_absences', 'program_notes', 'registration_payments')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- ===== 20261101090000_evaluations.sql =====
-- ===== بطاقة التقييم الشهرية والاستيراد من التطبيق السابق =====
-- معرّف التطبيق السابق (s01…، t-alaa…): الاستيراد يمكن إعادته دون تكرار
ALTER TABLE students ADD COLUMN legacy_id TEXT;
CREATE UNIQUE INDEX students_legacy_key ON students (legacy_id) WHERE legacy_id IS NOT NULL;
ALTER TABLE users ADD COLUMN legacy_id TEXT;
CREATE UNIQUE INDEX users_legacy_key ON users (legacy_id) WHERE legacy_id IS NOT NULL;

-- ملاحظة المعلم كما في البطاقة الورقية: المستوى (rating) والسلوك معًا
ALTER TABLE notes ADD COLUMN behavior TEXT CHECK (behavior IN ('excellent', 'good', 'average', 'weak'));
-- ملاحظة داخلية لا يراها الولي
ALTER TABLE notes ADD COLUMN visible_to_parent BOOLEAN NOT NULL DEFAULT true;
-- كاتب الملاحظة إن لم يكن حسابًا (مثال: «بطاقة تقييم أكتوبر»)
ALTER TABLE notes ADD COLUMN author_label TEXT;
ALTER TABLE notes ADD COLUMN legacy_id TEXT;
CREATE UNIQUE INDEX notes_legacy_key ON notes (legacy_id) WHERE legacy_id IS NOT NULL;

-- المستويات التي يدرّس فيها المعلم هذه المادة (فارغ = كل مستويات المادة)
ALTER TABLE teacher_subjects ADD COLUMN levels TEXT[];

-- ===== 20261102090000_messages_cards_signup.sql =====
-- ===== مراسلة الأولياء: محادثة مع أستاذ(ة) مادة أو مع الإدارة، حول تلميذ =====
CREATE TABLE threads (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target TEXT NOT NULL CHECK (target IN ('admin', 'subject')),
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (target = 'admin' OR subject_id IS NOT NULL)
);
CREATE INDEX threads_student_idx ON threads (student_id);

CREATE TABLE thread_messages (
  id SERIAL PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX thread_messages_thread_idx ON thread_messages (thread_id, id);

-- آخر رسالة قرأها كل مستعمل في كل محادثة (لعدد الرسائل غير المقروءة)
CREATE TABLE thread_reads (
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (thread_id, user_id)
);

-- ===== بطاقة التقييم الشهرية: ملاحظة واحدة لكل تلميذ ومادة وشهر عند الإدخال السريع =====
ALTER TABLE notes ADD COLUMN card_month TEXT;
CREATE UNIQUE INDEX notes_card_key ON notes (student_id, subject_id, card_month) WHERE card_month IS NOT NULL;

-- ===== تسجيل المعلمين بأنفسهم: الحساب ينتظر موافقة الإدارة =====
ALTER TABLE users ADD COLUMN approved BOOLEAN NOT NULL DEFAULT true;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user
    AND tablename IN ('threads', 'thread_messages', 'thread_reads')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 20261103090000_google_parents.sql
-- الدخول بحساب Google للأولياء + طلبات ربط الأبناء (توافق عليها الإدارة)
ALTER TABLE users ADD COLUMN google_sub TEXT;
ALTER TABLE users ADD COLUMN google_email TEXT;
CREATE UNIQUE INDEX users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;

CREATE TABLE parent_requests (
  id SERIAL PRIMARY KEY,
  ticket TEXT NOT NULL UNIQUE,
  google_sub TEXT NOT NULL UNIQUE,
  google_email TEXT,
  google_name TEXT,
  full_name TEXT,
  phone TEXT,
  children JSONB NOT NULL DEFAULT '[]',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'rejected')),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ
);
ALTER TABLE parent_requests ENABLE ROW LEVEL SECURITY;

-- 20261104090000_fee_adjustments.sql
-- تعديل مبلغ شهر معيّن لتلميذ أو طفل (غياب شهر كامل أو جزء منه، أو مبلغ آخر)
CREATE TABLE fee_adjustments (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  child_id INTEGER REFERENCES program_children(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('exempt', 'absent_days', 'amount')),
  value NUMERIC(10, 3),
  reason TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((student_id IS NULL) <> (child_id IS NULL))
);
CREATE UNIQUE INDEX fee_adjustments_student_month ON fee_adjustments (student_id, month) WHERE student_id IS NOT NULL;
CREATE UNIQUE INDEX fee_adjustments_child_month ON fee_adjustments (child_id, month) WHERE child_id IS NOT NULL;
ALTER TABLE fee_adjustments ENABLE ROW LEVEL SECURITY;

-- 20261105090000_program_slots.sql
-- جدول أوقات البرنامج التربوي: حصص أسبوعية لكل قسم (day: 1 = الإثنين ... 7 = الأحد)
CREATE TABLE program_slots (
  id SERIAL PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES program_classes(id) ON DELETE CASCADE,
  day SMALLINT NOT NULL CHECK (day BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  title TEXT,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  room TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE program_slots ENABLE ROW LEVEL SECURITY;

-- 20261106090000_program_posts.sql
-- أنشطة وتمارين ورسائل لكامل قسم في البرنامج التربوي (يراها أولياء أطفال القسم)
CREATE TABLE program_posts (
  id SERIAL PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES program_classes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'activity' CHECK (kind IN ('activity', 'message')),
  title TEXT NOT NULL,
  body TEXT,
  due_date DATE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX program_posts_class_idx ON program_posts (class_id, created_at DESC);
ALTER TABLE program_posts ENABLE ROW LEVEL SECURITY;

-- 20261107090000_staff_formulas_partners.sql
-- مرافقو البرنامج التربوي: لا علاقة لهم بالمواد والمستويات، وأجرتهم شهرية
ALTER TABLE users ADD COLUMN program_staff BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN monthly_salary NUMERIC(10, 3);
ALTER TABLE users ADD COLUMN super_admin BOOLEAN NOT NULL DEFAULT false;
-- خلاص المرافق الشهري في دفتر المصاريف (مرة واحدة لكل شهر)
ALTER TABLE ledger_entries ADD COLUMN teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX ledger_teacher_salary_month ON ledger_entries (teacher_id, salary_month)
  WHERE teacher_id IS NOT NULL AND salary_month IS NOT NULL;

-- صيغ القسم (مثلًا أثر: «أفلا ينظرون» 80 أو «أفلا ينظرون + لسان العرب» 120)
ALTER TABLE program_classes ADD COLUMN formulas JSONB NOT NULL DEFAULT '[]';
ALTER TABLE program_children ADD COLUMN formula TEXT;

-- الشركاء: نصيب من المرابيح الشهرية، وما دُفع لكل شريك
CREATE TABLE partner_payments (
  id SERIAL PRIMARY KEY,
  partner TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount <> 0),
  paid_on DATE NOT NULL,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE partner_payments ENABLE ROW LEVEL SECURITY;

-- 20261108090000_center_debts.sql
-- ديون المركز (Crédits): لكل جهة دائنة مبلغ، وكل تسديد ينقص الباقي
CREATE TABLE center_debts (
  id SERIAL PRIMARY KEY,
  creditor TEXT NOT NULL,
  description TEXT,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  since DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE center_debt_payments (
  id SERIAL PRIMARY KEY,
  debt_id INTEGER NOT NULL REFERENCES center_debts(id) ON DELETE CASCADE,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  note TEXT,
  ledger_id INTEGER REFERENCES ledger_entries(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE center_debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_debt_payments ENABLE ROW LEVEL SECURITY;

-- 20261109090000_pay_per_child.sql
-- أجرة المرافق حسب عدد الأطفال: مبلغ عن كل طفل يدفع في أقسامه (مثلًا أمال: 40 = نصف 80 في أثر)
ALTER TABLE users ADD COLUMN pay_per_child NUMERIC(10, 3);

-- 20261110090000_month_closings.sql
-- تسكير الشهر: تُجمَّد أرقام الشهر (نقدًا) ونصيب كل شريك، ولا تُسجَّل بعدها عملية بتاريخ ذلك الشهر
CREATE TABLE month_closings (
  month TEXT PRIMARY KEY,
  income NUMERIC(12, 3) NOT NULL,
  expense NUMERIC(12, 3) NOT NULL,
  net NUMERIC(12, 3) NOT NULL,
  shares JSONB NOT NULL DEFAULT '{}',
  details JSONB NOT NULL DEFAULT '{}',
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE month_closings ENABLE ROW LEVEL SECURITY;

-- 20261111090000_fee_extras.sql
-- مبلغ يُضاف إلى مستحق شهر معيّن (مثلًا معلوم التسجيل 40 مع أول شهر)، يجتمع مع أي تعديل آخر على نفس الشهر
CREATE TABLE fee_extras (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  child_id INTEGER REFERENCES program_children(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  reason TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((student_id IS NULL) <> (child_id IS NULL))
);
CREATE INDEX fee_extras_student_idx ON fee_extras (student_id);
CREATE INDEX fee_extras_child_idx ON fee_extras (child_id);
ALTER TABLE fee_extras ENABLE ROW LEVEL SECURITY;

-- المنتجات (مثلًا «المرجع في العربية»): كل بيع يُحتسب مدخولًا في شهر تاريخه
CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price NUMERIC(10, 3) CHECK (price >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE product_sales (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
  child_id INTEGER REFERENCES program_children(id) ON DELETE SET NULL,
  buyer_name TEXT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price NUMERIC(10, 3) NOT NULL CHECK (unit_price >= 0),
  amount NUMERIC(10, 3) NOT NULL CHECK (amount >= 0),
  sold_on DATE NOT NULL,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_sales_sold_on_idx ON product_sales (sold_on);
CREATE INDEX product_sales_student_idx ON product_sales (student_id);
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_sales ENABLE ROW LEVEL SECURITY;

-- تلميذ يدفع معلومه كاملًا حتى لو عنده إخوة مسجّلون
ALTER TABLE students ADD COLUMN no_sibling BOOLEAN NOT NULL DEFAULT false;

-- معلوم التسجيل يمكن أن يكون 0 (معفى) حتى يُعرف أنه حُسم
ALTER TABLE fee_extras DROP CONSTRAINT fee_extras_amount_check;
ALTER TABLE fee_extras ADD CONSTRAINT fee_extras_amount_check CHECK (amount >= 0);

-- تعديل دفعة بعد تسليم الوصل: نفس رقم الوصل، مع تاريخ آخر تعديل
ALTER TABLE payments ADD COLUMN edited_at TIMESTAMPTZ;
ALTER TABLE program_payments ADD COLUMN edited_at TIMESTAMPTZ;

-- تاريخ المعلوم الشهري: تغيير المعلوم (مثلًا باقة) يُطبَّق من شهر معيّن، والأشهر السابقة تبقى بمعلومها القديم.
-- كل سطر: المعلوم والتخفيض اللذان يُطبَّقان على الأشهر حتى upto_month (شامل)
CREATE TABLE fee_history (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  child_id INTEGER REFERENCES program_children(id) ON DELETE CASCADE,
  upto_month TEXT NOT NULL,
  monthly_fee NUMERIC(10, 3),
  discount NUMERIC(10, 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((student_id IS NULL) <> (child_id IS NULL))
);
CREATE INDEX fee_history_student_idx ON fee_history (student_id);
CREATE INDEX fee_history_child_idx ON fee_history (child_id);
ALTER TABLE fee_history ENABLE ROW LEVEL SECURITY;

-- صلاحيات كل إداري (المشرف العام له كل الصلاحيات)
ALTER TABLE users ADD COLUMN permissions JSONB;
-- ملفات المحاسبة: وصولات كل معاملة (حسب الشهر) وملفات المركز
CREATE TABLE documents (
  id SERIAL PRIMARY KEY,
  folder TEXT NOT NULL CHECK (folder IN ('month', 'center')),
  month TEXT,
  ledger_id INTEGER REFERENCES ledger_entries(id) ON DELETE SET NULL,
  receipt_no INTEGER,
  title TEXT,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX documents_month_idx ON documents (folder, month);
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;

-- الصندوق اليومي: من أين دُفع كل مصروف، وحركات الصندوق (سحب صاحب المشروع، إيداع، عدّ)
ALTER TABLE ledger_entries ADD COLUMN paid_from TEXT NOT NULL DEFAULT 'cash';
CREATE TABLE cash_moves (
  id SERIAL PRIMARY KEY,
  date DATE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('withdraw', 'deposit', 'count')),
  person TEXT,
  amount NUMERIC(10, 3) NOT NULL CHECK (amount >= 0),
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cash_moves_date_idx ON cash_moves (date);
ALTER TABLE cash_moves ENABLE ROW LEVEL SECURITY;

-- إيقاف عدّ ساعات المدرّسين لفترة (عطلة، امتحانات…): لكل المدرّسين أو لمدرّس واحد
CREATE TABLE payroll_pauses (
  id SERIAL PRIMARY KEY,
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  teacher_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (date_from <= date_to)
);
ALTER TABLE payroll_pauses ENABLE ROW LEVEL SECURITY;

-- ===== 20261120090000_round_hours.sql =====
-- حصة 1:45 تُحتسب ساعتين للمدرّس (بقرار من الإدارة)
ALTER TABLE users ADD COLUMN IF NOT EXISTS round_hours BOOLEAN NOT NULL DEFAULT false;

-- ===== 20261120100000_task_board.sql =====
-- لوحة المهام: ترتيب البطاقات في كل عمود، وقائمة تحقق (checklist) لكل مهمة
ALTER TABLE center_tasks ADD COLUMN IF NOT EXISTS position INTEGER;
ALTER TABLE center_tasks ADD COLUMN IF NOT EXISTS checklist JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ===== 20261121090000_accounting_folders.sql =====
-- فضاء المحاسبة: كشوفات البنك ومحاضر الاجتماعات (PV) كملفات مجمّعة
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_folder_check;
ALTER TABLE documents ADD CONSTRAINT documents_folder_check CHECK (folder IN ('month', 'center', 'bank', 'pv'));
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doc_date DATE;

-- ===== 20261122090000_impersonation.sql =====
-- تجربة الواجهة: المدير يفتح التطبيقة بحساب آخر (للاطّلاع فقط)
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonator_id INTEGER REFERENCES users(id) ON DELETE CASCADE;

-- ===== 20261123090000_teacher_also_program.sql =====
-- معلم الدعم يمكن أن يكون مؤطّرًا في البرنامج التربوي أيضًا (يحتفظ بمعلوم الساعة)
ALTER TABLE users ADD COLUMN IF NOT EXISTS also_program BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS volunteer BOOLEAN NOT NULL DEFAULT false;

-- ===== 20261124090000_task_content.sql =====
-- محتوى تعليمي في مهام القسم: رابط فيديو وملفات مرفقة
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS video_url TEXT;
CREATE TABLE IF NOT EXISTS task_files (
  id SERIAL PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_files_task_idx ON task_files (task_id);
ALTER TABLE task_files ENABLE ROW LEVEL SECURITY;

-- ===== 20261125090000_post_content.sql =====
-- منشورات أقسام البرنامج التربوي: رابط فيديو وملفات مرفقة
ALTER TABLE program_posts ADD COLUMN IF NOT EXISTS video_url TEXT;
CREATE TABLE IF NOT EXISTS program_post_files (
  id SERIAL PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES program_posts(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS program_post_files_post_idx ON program_post_files (post_id);
ALTER TABLE program_post_files ENABLE ROW LEVEL SECURITY;

-- ===== 20261126090000_last_seen.sql =====
-- آخر نشاط لكل حساب (يظهر للمدير والإدارة)
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ;

-- ===== 20261127090000_fixed_expenses.sql =====
-- المصاريف القارّة (الكراء، المحاسبة والقباضة، الفواتير…) تُدفع كل شهر وتُذكَّر بها الإدارة
CREATE TABLE IF NOT EXISTS fixed_expenses (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  amount NUMERIC(12,3) NOT NULL DEFAULT 0,
  due_day INT NOT NULL DEFAULT 1 CHECK (due_day BETWEEN 1 AND 31),
  paid_from TEXT NOT NULL DEFAULT 'cash',
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE fixed_expenses ENABLE ROW LEVEL SECURITY;
-- دفعة مصروف قارّ في السجلّ: لأي مصروف قارّ ولأي شهر
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS fixed_id INT REFERENCES fixed_expenses(id) ON DELETE SET NULL;
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS fixed_month TEXT;
CREATE INDEX IF NOT EXISTS ledger_fixed_idx ON ledger_entries (fixed_id, fixed_month);
-- مدرّس قسم في التربوي من الأولياء: حساب مؤطّر مرتبط بحساب الولي
ALTER TABLE users ADD COLUMN IF NOT EXISTS linked_parent_id INT REFERENCES users(id) ON DELETE SET NULL;

-- ===== 20261128090000_program_whatsapp.sql =====
-- مجموعات واتساب للبرنامج التربوي: لكل الأطفال أو لقسم معيّن
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS program BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE whatsapp_groups ADD COLUMN IF NOT EXISTS class_id INT REFERENCES program_classes(id) ON DELETE CASCADE;

-- ===== 20261129090000_program_requests.sql =====
-- طلبات التسجيل في البرنامج التربوي (رابط عمومي): تؤكّدها الإدارة وتلحق كل طفل بقسمه
CREATE TABLE IF NOT EXISTS program_requests (
  id SERIAL PRIMARY KEY,
  parent_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  children JSONB NOT NULL DEFAULT '[]',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  handled_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE program_requests ENABLE ROW LEVEL SECURITY;
-- الموارد البشرية: أجرة شخص تُحتسب في فضاء المحاسبة (مثلًا أجرة المحاسب)، وحساب دخول لكل شخص
ALTER TABLE staff ADD COLUMN IF NOT EXISTS accounting_category TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_id INT REFERENCES staff(id) ON DELETE SET NULL;

-- ===== 20261130090000_login_sent.sql =====
-- تاريخ إرسال بيانات الدخول (اسم المستخدم وكلمة السر) لصاحب الحساب
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_sent_at TIMESTAMPTZ;

-- ===== 20261130100000_account_disabled.sql =====
-- حساب موقوف: لا يدخل للمنصّة (مثلًا ولي خرج ابنه)
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT false;

-- ===== 20261201090000_substitutions.sql =====
-- تعويض حصة: مدرّس آخر يعوّض المدرّس الغائب في تاريخ معيّن (الساعات والغيابات له)
CREATE TABLE IF NOT EXISTS session_substitutions (
  id SERIAL PRIMARY KEY,
  timetable_id INT NOT NULL REFERENCES timetable(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  substitute_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (timetable_id, date)
);
CREATE INDEX IF NOT EXISTS session_substitutions_sub_idx ON session_substitutions (substitute_id, date);
ALTER TABLE session_substitutions ENABLE ROW LEVEL SECURITY;

-- ===== 20261202090000_sale_phone.sql =====
-- هاتف المشتري (شخص من خارج المركز) عند بيع منتج
ALTER TABLE product_sales ADD COLUMN IF NOT EXISTS buyer_phone TEXT;

-- ===== 20261203090000_voice_clips.sql =====
-- رسائل صوتية: المعلم أو الإدارة يسجّل رسالة صوتية للأولياء (في المحادثات ورسائل القسم)
CREATE TABLE IF NOT EXISTS voice_clips (
  id SERIAL PRIMARY KEY,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  seconds INTEGER,
  data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE voice_clips ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_messages ADD COLUMN IF NOT EXISTS audio_id INTEGER REFERENCES voice_clips(id) ON DELETE SET NULL;
ALTER TABLE program_posts ADD COLUMN IF NOT EXISTS audio_id INTEGER REFERENCES voice_clips(id) ON DELETE SET NULL;

-- ===== 20261204090000_game.sql =====
-- ركن التحدّي (gamification): بنك أسئلة تدخله الإدارة فقط، جولات، نقاط، نجوم، شارات وترتيب حسب القسم
CREATE TABLE IF NOT EXISTS game_questions (
  id SERIAL PRIMARY KEY,
  level TEXT,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mcq', 'truefalse', 'order', 'match')),
  prompt TEXT NOT NULL,
  data JSONB NOT NULL,
  explanation TEXT,
  points INTEGER NOT NULL DEFAULT 10 CHECK (points BETWEEN 1 AND 100),
  time_limit INTEGER NOT NULL DEFAULT 30 CHECK (time_limit BETWEEN 5 AND 300),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_questions_level_idx ON game_questions (level, subject_id) WHERE active;
ALTER TABLE game_questions ENABLE ROW LEVEL SECURITY;
-- جولة: أسئلة مختارة، السؤال الحالي ووقت عرضه (التوقيت يُحسب في الخادم)
CREATE TABLE IF NOT EXISTS game_sessions (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  played_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  level TEXT NOT NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  question_ids INTEGER[] NOT NULL,
  current_index INTEGER NOT NULL DEFAULT 0,
  served_at TIMESTAMPTZ,
  score INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  stars INTEGER,
  badges_before TEXT[] NOT NULL DEFAULT '{}',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS game_sessions_student_idx ON game_sessions (student_id, finished_at);
ALTER TABLE game_sessions ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS game_attempts (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  question_id INTEGER REFERENCES game_questions(id) ON DELETE SET NULL,
  correct BOOLEAN NOT NULL,
  ms INTEGER NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_attempts_student_idx ON game_attempts (student_id, created_at);
ALTER TABLE game_attempts ENABLE ROW LEVEL SECURITY;

-- ===== 20261205090000_voice_notes_switch.sql =====
-- تقييم صوتي: المعلم يسجّل رسالة صوتية مع الملاحظة (يسمعها الولي)
ALTER TABLE notes ADD COLUMN IF NOT EXISTS audio_id INTEGER REFERENCES voice_clips(id) ON DELETE SET NULL;
ALTER TABLE program_notes ADD COLUMN IF NOT EXISTS audio_id INTEGER REFERENCES voice_clips(id) ON DELETE SET NULL;
-- حسابان لنفس الشخص (مدير ومعلّم): التبديل بينهما دون إعادة الدخول
ALTER TABLE users ADD COLUMN IF NOT EXISTS switch_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- ===== 20261206090000_polls.sql =====
-- تصويت مباشر للأولياء (اجتماع): رابط/QR دون حساب، مجهول الهوية، نتائج حيّة
CREATE TABLE IF NOT EXISTS polls (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  criteria JSONB NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  allow_comment BOOLEAN NOT NULL DEFAULT true,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE polls ENABLE ROW LEVEL SECURITY;
-- صوت واحد لكل جهاز (يمكن تعديله)، دون أي معطى شخصي
CREATE TABLE IF NOT EXISTS poll_votes (
  id SERIAL PRIMARY KEY,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  answers JSONB NOT NULL,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (poll_id, device)
);
ALTER TABLE poll_votes ENABLE ROW LEVEL SECURITY;

-- ===== 20261207090000_exams.sql =====
-- امتحانات للعموم: الإدارة تنشئ الامتحان وترسل رابطه، المترشّح يكتب اسمه ولقبه وعمره، والنتائج تصل للإدارة
CREATE TABLE IF NOT EXISTS exams (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  intro TEXT,
  sections JSONB NOT NULL DEFAULT '[]',
  questions JSONB NOT NULL DEFAULT '[]',
  show_feedback BOOLEAN NOT NULL DEFAULT true,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS exam_attempts (
  id SERIAL PRIMARY KEY,
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  age INTEGER,
  total INTEGER NOT NULL,
  grade TEXT,
  correct INTEGER NOT NULL,
  q_count INTEGER NOT NULL,
  skills JSONB NOT NULL DEFAULT '[]',
  answers JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exam_attempts_exam_idx ON exam_attempts (exam_id, created_at DESC);
ALTER TABLE exam_attempts ENABLE ROW LEVEL SECURITY;

-- ===== 20261208090000_teacher_past_dues.sql =====
-- مستحقات سابقة للمدرّسين (أشهر قبل استعمال التطبيقة: سبتمبر، أكتوبر…): تبقى متخلّدة بذمّة الإدارة حتى تُدفع
CREATE TABLE IF NOT EXISTS teacher_past_dues (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  amount NUMERIC(10, 3) NOT NULL CHECK (amount > 0),
  hours NUMERIC(6, 2),
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teacher_past_dues_idx ON teacher_past_dues (teacher_id, month);
ALTER TABLE teacher_past_dues ENABLE ROW LEVEL SECURITY;

-- ===== 20261209090000_game_import.sql =====
-- استيراد أسئلة ركن التحدّي من ملف (PDF / Word / Excel) بالذكاء الاصطناعي: يُعالَج في الخلفية ثمّ يُعرض للمعاينة
CREATE TABLE IF NOT EXISTS game_import_jobs (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  filename TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('pdf', 'text')),
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'error')),
  result JSONB,
  skipped INTEGER,
  notes TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
ALTER TABLE game_import_jobs ENABLE ROW LEVEL SECURITY;

-- ===== 20261210090000_stay.sql =====
-- 🏨 حجز الغرف في دار أوغوز (daroguz.com): الغرف والأجنحة كما في ملف «Répartition des chambres»
-- الصفحة مخفيّة حتى يفعّلها المدير (settings.stay.enabled). السعر يدخله المدير تحت كل غرفة.
CREATE TABLE IF NOT EXISTS stay_rooms (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('room', 'suite')),
  floor TEXT NOT NULL,
  bedrooms INTEGER NOT NULL DEFAULT 1,
  adults INTEGER NOT NULL,
  children INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  features JSONB NOT NULL DEFAULT '[]',
  photos JSONB NOT NULL DEFAULT '[]',
  site_price NUMERIC(10, 3),
  source_url TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  price NUMERIC(10, 3),
  active BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE stay_rooms ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS stay_bookings (
  id SERIAL PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES stay_rooms(id) ON DELETE CASCADE,
  parent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  adults INTEGER NOT NULL CHECK (adults >= 1),
  children INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  price NUMERIC(10, 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- غرفة واحدة = حجز واحد قائم
CREATE UNIQUE INDEX IF NOT EXISTS stay_bookings_room_live ON stay_bookings (room_id) WHERE status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS stay_bookings_parent ON stay_bookings (parent_id);
ALTER TABLE stay_bookings ENABLE ROW LEVEL SECURITY;

INSERT INTO stay_rooms (slug, name, kind, floor, bedrooms, adults, children, label, features, photos, site_price, source_url, sort) VALUES
  ('rimel-1', 'Rimel 1', 'room', 'rdc', 1, 4, 0, 'غرفة تطلّ على الحديقة', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "إطلالة على الحديقة والمسبح", "باب يفتح على الحديقة"]'::jsonb, '["stay/rimel-1-1.jpg", "stay/rimel-1-2.jpg", "stay/rimel-1-3.jpg", "stay/rimel-1-4.jpg", "stay/rimel-1-5.jpg"]'::jsonb, 350, 'https://daroguz.com/rooms/rimel-1/', 1),
  ('rimel-2', 'Rimel 2', 'room', 'rdc', 1, 4, 0, 'غرفة بجاكوزي', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على المدينة", "جاكوزي"]'::jsonb, '["stay/rimel-2-1.jpg", "stay/rimel-2-2.jpg", "stay/rimel-2-3.jpg"]'::jsonb, 350, 'https://daroguz.com/rooms/rimel-2/', 2),
  ('rimel-3', 'Rimel 3', 'room', 'rdc', 1, 3, 1, 'غرفة عادية', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "باب يفتح على تيراس خارجي"]'::jsonb, '["stay/rimel-3-1.jpg", "stay/rimel-3-2.jpg", "stay/rimel-3-3.jpg", "stay/rimel-3-4.jpg"]'::jsonb, NULL, 'https://daroguz.com/rooms/rimel-3/', 3),
  ('rimel-4', 'Rimel 4', 'room', 'rdc', 1, 3, 1, 'غرفة تطلّ على الحديقة', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "إطلالة على الحديقة والمسبح", "باب يفتح على تيراس خارجي"]'::jsonb, '["stay/rimel-4-1.jpg", "stay/rimel-4-2.jpg", "stay/rimel-4-3.jpg", "stay/rimel-4-4.jpg"]'::jsonb, NULL, 'https://daroguz.com/rooms/rimel-4/', 4),
  ('rimel-5', 'Rimel 5', 'room', '1', 1, 3, 1, 'غرفة', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على المدينة"]'::jsonb, '["stay/rimel-5-1.jpg", "stay/rimel-5-2.jpg", "stay/rimel-5-3.jpg", "stay/rimel-5-4.jpg"]'::jsonb, 320, 'https://daroguz.com/rooms/rimel-5/', 5),
  ('rimel-6', 'Rimel 6', 'room', '1', 1, 2, 2, 'غرفة عادية', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على المدينة"]'::jsonb, '["stay/rimel-6-1.jpg", "stay/rimel-6-2.jpg", "stay/rimel-6-3.jpg"]'::jsonb, 320, 'https://daroguz.com/rooms/rimel-6/', 6),
  ('rimel-7', 'Rimel 7', 'room', '1', 1, 3, 1, 'غرفة عادية', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة تطلّ على البحر"]'::jsonb, '["stay/rimel-7-1.jpg", "stay/rimel-7-2.jpg", "stay/rimel-7-3.jpg"]'::jsonb, 320, 'https://daroguz.com/rooms/rimel-7/', 7),
  ('rimel-8', 'Rimel 8', 'room', '1', 1, 2, 0, 'غرفة تطلّ على الحديقة', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على الحديقة والبحر"]'::jsonb, '["stay/rimel-8-1.jpg", "stay/rimel-8-2.jpg", "stay/rimel-8-3.jpg", "stay/rimel-8-4.jpg", "stay/rimel-8-5.jpg"]'::jsonb, NULL, 'https://daroguz.com/rooms/rimel-8/', 8),
  ('oguz-5', 'Oguz 5', 'room', '2', 1, 3, 1, 'غرفة عادية', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على المدينة"]'::jsonb, '["stay/oguz-5-1.jpg", "stay/oguz-5-2.jpg", "stay/oguz-5-3.jpg"]'::jsonb, 350, 'https://daroguz.com/rooms/oguz-5/', 9),
  ('oguz-6', 'Oguz 6', 'room', '2', 1, 3, 1, 'غرفة عادية', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة على المدينة"]'::jsonb, '["stay/oguz-6-1.jpg", "stay/oguz-6-2.jpg", "stay/oguz-6-3.jpg", "stay/oguz-6-4.jpg"]'::jsonb, 320, 'https://daroguz.com/rooms/oguz-6/', 10),
  ('oguz-7', 'Oguz 7', 'room', '2', 1, 4, 0, 'غرفة واسعة', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "إطلالة على المدينة", "غرفة فسيحة"]'::jsonb, '["stay/oguz-7-1.jpg", "stay/oguz-7-2.jpg", "stay/oguz-7-3.jpg", "stay/oguz-7-4.jpg"]'::jsonb, NULL, 'https://daroguz.com/rooms/oguz-7/', 11),
  ('oguz-3', 'Oguz 3', 'room', '2', 1, 2, 2, 'غرفة تطلّ على البحر', '["سرير مزدوج", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة بانوراميّة على البحر والحديقة والمسبح"]'::jsonb, '["stay/oguz-3-1.jpg", "stay/oguz-3-2.jpg", "stay/oguz-3-3.jpg", "stay/oguz-3-4.jpg"]'::jsonb, 380, 'https://daroguz.com/rooms/oguz-3/', 12),
  ('demna-2', 'Demna 2', 'suite', '1', 2, 5, 0, 'جناح عادي', '["غرفتان منفصلتان", "سرير مزدوج + سريران منفصلان", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "تيراس"]'::jsonb, '["stay/demna-2-1.jpg", "stay/demna-2-2.jpg", "stay/demna-2-3.jpg"]'::jsonb, 500, 'https://daroguz.com/rooms/demna-2/', 13),
  ('demna-3', 'Demna 3', 'suite', '1', 2, 5, 0, 'جناح عادي', '["غرفتان منفصلتان", "سرير مزدوج + سريران منفصلان", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "تيراس", "إطلالة على البحر والحديقة والمسبح"]'::jsonb, '["stay/demna-3-1.jpg", "stay/demna-3-2.jpg", "stay/demna-3-3.jpg", "stay/demna-3-4.jpg"]'::jsonb, 500, 'https://daroguz.com/rooms/demna-3/', 14),
  ('oguz-1', 'Oguz 1', 'suite', '2', 2, 5, 0, 'جناح يطلّ على البحر', '["غرفتان منفصلتان", "سرير مزدوج + سريران منفصلان", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة بانوراميّة على البحر"]'::jsonb, '["stay/oguz-1-1.jpg", "stay/oguz-1-2.jpg", "stay/oguz-1-3.jpg", "stay/oguz-1-4.jpg"]'::jsonb, 580, 'https://daroguz.com/rooms/oguz-1/', 15),
  ('oguz-4', 'Oguz 4', 'suite', '2', 2, 5, 0, 'جناح يطلّ على البحر', '["غرفتان منفصلتان", "سرير مزدوج + سريران منفصلان", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "شرفة", "إطلالة بانوراميّة على البحر"]'::jsonb, '["stay/oguz-4-1.jpg", "stay/oguz-4-2.jpg", "stay/oguz-4-3.jpg", "stay/oguz-4-4.jpg", "stay/oguz-4-5.jpg", "stay/oguz-4-6.jpg", "stay/oguz-4-7.jpg"]'::jsonb, 580, 'https://daroguz.com/rooms/oguz-4/', 16),
  ('oguz-2', 'Oguz 2', 'suite', '2', 2, 5, 0, 'جناح فاخر', '["غرفتان منفصلتان", "سرير مزدوج + سريران منفصلان", "بيت ماء", "تلفاز", "مكيّف", "ميني بار", "تيراس يطلّ على البحر", "إطلالة بانوراميّة"]'::jsonb, '["stay/oguz-2-1.jpg", "stay/oguz-2-2.jpg", "stay/oguz-2-3.jpg", "stay/oguz-2-4.jpg", "stay/oguz-2-5.jpg", "stay/oguz-2-6.jpg", "stay/oguz-2-7.jpg"]'::jsonb, 580, 'https://daroguz.com/rooms/oguz-2/', 17)
ON CONFLICT (slug) DO NOTHING;

-- ===== 20261211090000_stay_audience.sql =====
-- حجز الغرف: المدير يختار من يرى الصفحة ويحجز (أولياء الدعم، أولياء التربوي، المدرّسون، أو أشخاص من خارج فيد برابط عمومي)
-- حجز شخص خارجي: دون حساب، بالاسم والهاتف
ALTER TABLE stay_bookings ALTER COLUMN parent_id DROP NOT NULL;
ALTER TABLE stay_bookings ADD COLUMN IF NOT EXISTS guest_name TEXT;
ALTER TABLE stay_bookings ADD COLUMN IF NOT EXISTS guest_phone TEXT;

-- ===== 20261211100000_game_v2.sql =====
-- ركن التحدّي v2: محاور، فروع المادّة (علوم: حساب / إيقاظ)، صور، وأنواع أسئلة جديدة
ALTER TABLE game_questions DROP CONSTRAINT IF EXISTS game_questions_kind_check;
ALTER TABLE game_questions ADD CONSTRAINT game_questions_kind_check
  CHECK (kind IN ('mcq', 'truefalse', 'order', 'match', 'connect', 'categorize', 'type'));
-- الفرع: لمادّة مثل «علوم(حساب+إيقاظ)» — كل فرع تحدّيه وترتيبه
ALTER TABLE game_questions ADD COLUMN IF NOT EXISTS branch TEXT;
-- المحور: فارغ = سؤال شامل لكل المحاور
ALTER TABLE game_questions ADD COLUMN IF NOT EXISTS topic TEXT;
-- صورة السؤال (معرّف في game_images)
ALTER TABLE game_questions ADD COLUMN IF NOT EXISTS image INTEGER;
CREATE INDEX IF NOT EXISTS game_questions_track_idx ON game_questions (level, subject_id, branch, topic) WHERE active;

ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS branch TEXT;
ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS topic TEXT;
CREATE INDEX IF NOT EXISTS game_attempts_question_idx ON game_attempts (student_id, question_id);

-- صور الأسئلة والاختيارات (مصغّرة في المتصفّح قبل الرفع)
CREATE TABLE IF NOT EXISTS game_images (
  id SERIAL PRIMARY KEY,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE game_images ENABLE ROW LEVEL SECURITY;

-- ===== 20261212090000_stay_tour.sql =====
-- 👁️ الجولة 360° لكل غرفة (من موقع daroguz.com): مشاهد الغرفة وبيت الماء والشرفة
ALTER TABLE stay_rooms ADD COLUMN IF NOT EXISTS tour JSONB NOT NULL DEFAULT '[]';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/demna-2-1.jpg"}, {"name": "الغرفة 2", "src": "stay/360/demna-2-2.jpg"}, {"name": "بيت الماء", "src": "stay/360/demna-2-3.jpg"}]'::jsonb WHERE slug = 'demna-2';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/demna-3-1.jpg"}, {"name": "الغرفة 2", "src": "stay/360/demna-3-2.jpg"}]'::jsonb WHERE slug = 'demna-3';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-1-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-1-2.jpg"}]'::jsonb WHERE slug = 'oguz-1';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-2-1.jpg"}, {"name": "الشرفة", "src": "stay/360/oguz-2-2.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-2-3.jpg"}]'::jsonb WHERE slug = 'oguz-2';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-3-1.jpg"}, {"name": "الشرفة", "src": "stay/360/oguz-3-2.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-3-3.jpg"}]'::jsonb WHERE slug = 'oguz-3';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-4-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-4-2.jpg"}]'::jsonb WHERE slug = 'oguz-4';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-5-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-5-2.jpg"}]'::jsonb WHERE slug = 'oguz-5';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-6-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-6-2.jpg"}]'::jsonb WHERE slug = 'oguz-6';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/oguz-7-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/oguz-7-2.jpg"}]'::jsonb WHERE slug = 'oguz-7';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-1-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-1-2.jpg"}]'::jsonb WHERE slug = 'rimel-1';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-2-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-2-2.jpg"}]'::jsonb WHERE slug = 'rimel-2';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-3-1.jpg"}]'::jsonb WHERE slug = 'rimel-3';
UPDATE stay_rooms SET tour = '[]'::jsonb WHERE slug = 'rimel-4';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-5-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-5-2.jpg"}]'::jsonb WHERE slug = 'rimel-5';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-6-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-6-2.jpg"}]'::jsonb WHERE slug = 'rimel-6';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-7-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-7-2.jpg"}]'::jsonb WHERE slug = 'rimel-7';
UPDATE stay_rooms SET tour = '[{"name": "الغرفة", "src": "stay/360/rimel-8-1.jpg"}, {"name": "بيت الماء", "src": "stay/360/rimel-8-2.jpg"}]'::jsonb WHERE slug = 'rimel-8';

-- ===== 20261213090000_polls_step.sql =====
-- التصويت المباشر: «كل الأسئلة معًا» أو «سؤال بسؤال» (المدير ينتقل من سؤال إلى آخر والنتائج تظهر مباشرة)
ALTER TABLE polls ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'all';
ALTER TABLE polls DROP CONSTRAINT IF EXISTS polls_mode_check;
ALTER TABLE polls ADD CONSTRAINT polls_mode_check CHECK (mode IN ('all', 'step'));
-- السؤال المعروض حاليًا في وضع «سؤال بسؤال» (NULL = لم يبدأ بعد)
ALTER TABLE polls ADD COLUMN IF NOT EXISTS current INTEGER;

-- ===== 20261214090000_polls_choice.sql =====
-- التصويت: نوعان — «تقييم» (سلّم من 1 إلى 5) أو «سبر آراء» (اختيارات يضعها المدير لكل سؤال، حتى 5)
ALTER TABLE polls ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'rating';
ALTER TABLE polls DROP CONSTRAINT IF EXISTS polls_kind_check;
ALTER TABLE polls ADD CONSTRAINT polls_kind_check CHECK (kind IN ('rating', 'choice'));
-- لكل سؤال قائمة اختياراته (سبر آراء فقط)
ALTER TABLE polls ADD COLUMN IF NOT EXISTS options JSONB;

-- ===== 20261215090000_polls_round.sql =====
-- «إعادة من البداية»: تُحذف الأصوات ويزيد رقم الجولة حتى تنسى هواتف الأولياء تصويتها السابق
ALTER TABLE polls ADD COLUMN IF NOT EXISTS round INTEGER NOT NULL DEFAULT 0;

-- ===== 20261216090000_stay_rimel8.sql =====
-- Rimel 8: كبيران + طفل (canapé واحد)
UPDATE stay_rooms SET children = 1 WHERE slug = 'rimel-8';

-- ===== 20261217090000_stay_rimel8_one.sql =====
-- Rimel 8: canapé واحد فقط (كبيران + طفل)
UPDATE stay_rooms SET children = 1 WHERE slug = 'rimel-8';

-- ===== 20261218090000_thread_files.sql =====
-- 📎 مرفقات الرسائل: صورة أو ملف يرفعه الوليّ (أو المدرّس / الإدارة) مع رسالته
CREATE TABLE IF NOT EXISTS thread_files (
  id SERIAL PRIMARY KEY,
  message_id INTEGER REFERENCES thread_messages(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS thread_files_message_idx ON thread_files (message_id);
ALTER TABLE thread_files ENABLE ROW LEVEL SECURITY;

-- ===== 20261219090000_program_advances.sql =====
-- تسبقة للمؤطّرين (البرنامج التربوي): عدّة تسبقات في الشهر، والخلاص النهائي مرّة واحدة
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS salary_kind TEXT;
DROP INDEX IF EXISTS ledger_teacher_salary_month;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_teacher_salary_month ON ledger_entries (teacher_id, salary_month)
  WHERE teacher_id IS NOT NULL AND salary_month IS NOT NULL AND salary_kind IS NULL;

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

-- 🎨 تاريخ دخول المؤطّر: الأجرة تُحتسب ابتداءً منه (الشهر الأوّل بالـ prorata)
ALTER TABLE users ADD COLUMN IF NOT EXISTS program_start DATE;

-- 🔑 كلمة سرّ الوليّ تبقى ظاهرة للإدارة: «إرسال الدخول» يبعث نفس كلمة السر دون تغييرها، والإدارة تنجم تبدّلها
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_password TEXT;

-- تسبقة للإطار الإداري والعاملين (الموارد البشرية): عدّة تسبقات في الشهر، والخلاص النهائي مرّة واحدة
DROP INDEX IF EXISTS ledger_salary_key;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_salary_key ON ledger_entries (staff_id, salary_month)
  WHERE staff_id IS NOT NULL AND salary_month IS NOT NULL AND salary_kind IS NULL;

-- 👥 الملتقى العائلي: مدعوّون بحساب (مدرّس، مؤطّر، وليّ، أو شخص من خارج فيد بحساب جديد) يرون الملتقى ويحجزون بأنفسهم
CREATE TABLE IF NOT EXISTS stay_invites (
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);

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

-- 💰 الملتقى العائلي: أسعار إضافية لكل غرفة (الخرجة العائلية، وجبة كبار، نشاط…) تُضاف إلى المبلغ الجملي للحجز
CREATE TABLE IF NOT EXISTS stay_extras (
  id SERIAL PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES stay_bookings(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  unit_price NUMERIC(10, 3) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  amount NUMERIC(10, 3) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stay_extras_booking ON stay_extras (booking_id);
ALTER TABLE stay_extras ENABLE ROW LEVEL SECURITY;

-- ===== 20261228090000_exam_timer.sql =====
-- امتحانات للعموم: مدّة محدّدة (بالدقائق) تبدأ عند فتح الامتحان ثمّ يُرسل آليًا،
-- ووضع «العلامة فقط» (لا تصحيح ولا تفاصيل للمترشّح)، والعمر اختياريّ
ALTER TABLE exams ADD COLUMN IF NOT EXISTS time_limit INTEGER;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS score_only BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS ask_age BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS timed_out BOOLEAN NOT NULL DEFAULT false;

-- ===== 20261228100000_exam_extra_points.sql =====
-- نقاط المخيّم إلى جانب الكويز (الصلاة، الأذكار، المجالس، الكلمة الختامية) لترتيب الأوائل
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}';
