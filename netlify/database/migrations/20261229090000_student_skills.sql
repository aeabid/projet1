-- مهارات التلميذ: ما يحسنه وما يحبّ يتعلّمه ويتمكّن فيه (بطاقات التلاميذ بالصور)
ALTER TABLE students ADD COLUMN IF NOT EXISTS skill_good TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS skill_want TEXT;
