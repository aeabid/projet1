-- تسبقة للإطار الإداري والعاملين (الموارد البشرية): عدّة تسبقات في الشهر، والخلاص النهائي مرّة واحدة
DROP INDEX IF EXISTS ledger_salary_key;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_salary_key ON ledger_entries (staff_id, salary_month)
  WHERE staff_id IS NOT NULL AND salary_month IS NOT NULL AND salary_kind IS NULL;
