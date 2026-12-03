-- 👥 الملتقى العائلي: مدعوّون بحساب (مدرّس، مؤطّر، وليّ، أو شخص من خارج فيد بحساب جديد) يرون الملتقى ويحجزون بأنفسهم
CREATE TABLE IF NOT EXISTS stay_invites (
  event_id INTEGER NOT NULL REFERENCES stay_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);
