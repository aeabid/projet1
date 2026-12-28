-- توزيع المصروف على عدّة أشهر (فاتورة الضوء والماء كل 2/3/6 أشهر، اشتراك سنوي…)
-- الصندوق يبقى يشوف الدفعة مرّة وحدة نهار الدفع، والربح الشهري يشوف جزء في كل شهر
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS spread_from TEXT;
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS spread_months SMALLINT;

CREATE OR REPLACE VIEW ledger_spread WITH (security_invoker = true) AS
SELECT l.id, l.direction, l.activity, l.category, l.staff_id, l.teacher_id, l.course_id, l.fixed_id, l.paid_from, l.salary_month, l.date,
  CASE WHEN k.n > 1 THEN to_char((l.spread_from || '-01')::date + g.i * interval '1 month', 'YYYY-MM')
       ELSE COALESCE(l.salary_month, to_char(l.date, 'YYYY-MM')) END AS m,
  CASE WHEN k.n > 1 THEN to_char((l.spread_from || '-01')::date + g.i * interval '1 month', 'YYYY-MM')
       ELSE to_char(l.date, 'YYYY-MM') END AS dm,
  CASE WHEN k.n > 1 THEN CASE WHEN g.i = k.n - 1 THEN l.amount - round(l.amount / k.n, 3) * (k.n - 1) ELSE round(l.amount / k.n, 3) END
       ELSE l.amount END AS amount
FROM ledger_entries l
CROSS JOIN LATERAL (SELECT CASE WHEN l.spread_months > 1 AND l.spread_from ~ '^\d{4}-\d{2}$' THEN l.spread_months::int ELSE 1 END AS n) k
CROSS JOIN LATERAL generate_series(0, k.n - 1) g(i);
