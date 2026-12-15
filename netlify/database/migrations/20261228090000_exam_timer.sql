-- امتحانات للعموم: مدّة محدّدة (بالدقائق) تبدأ عند فتح الامتحان ثمّ يُرسل آليًا،
-- ووضع «العلامة فقط» (لا تصحيح ولا تفاصيل للمترشّح)، والعمر اختياريّ
ALTER TABLE exams ADD COLUMN IF NOT EXISTS time_limit INTEGER;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS score_only BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS ask_age BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS timed_out BOOLEAN NOT NULL DEFAULT false;
