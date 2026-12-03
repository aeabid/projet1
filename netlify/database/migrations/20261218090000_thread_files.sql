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
