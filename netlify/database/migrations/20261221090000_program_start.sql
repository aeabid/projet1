-- 🎨 تاريخ دخول المؤطّر: الأجرة تُحتسب ابتداءً منه (الشهر الأوّل بالـ prorata)
ALTER TABLE users ADD COLUMN IF NOT EXISTS program_start DATE;
