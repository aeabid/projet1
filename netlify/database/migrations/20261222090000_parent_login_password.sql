-- 🔑 كلمة سرّ الوليّ تبقى ظاهرة للإدارة: «إرسال الدخول» يبعث نفس كلمة السر دون تغييرها، والإدارة تنجم تبدّلها
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_password TEXT;
