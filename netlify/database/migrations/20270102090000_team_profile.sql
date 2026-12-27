-- 🪪 ملف كل شخص في الفريق: بطاقة التعريف وبقيّة المعطيات (المدرّسون والمؤطّرون في users، والعاملون في staff)
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS hire_date DATE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_note TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS cin TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS hire_date DATE;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS profile_note TEXT;
