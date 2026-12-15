-- نقاط المخيّم إلى جانب الكويز (الصلاة، الأذكار، المجالس، الكلمة الختامية) لترتيب الأوائل
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}';
