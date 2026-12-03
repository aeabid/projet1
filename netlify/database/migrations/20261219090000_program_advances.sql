-- تسبقة للمؤطّرين (البرنامج التربوي): عدّة تسبقات في الشهر، والخلاص النهائي مرّة واحدة
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS salary_kind TEXT;
DROP INDEX IF EXISTS ledger_teacher_salary_month;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_teacher_salary_month ON ledger_entries (teacher_id, salary_month)
  WHERE teacher_id IS NOT NULL AND salary_month IS NOT NULL AND salary_kind IS NULL;
