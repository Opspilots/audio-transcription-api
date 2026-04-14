-- 002_audio_recordings.sql — Audio recordings table for upload + transcription
-- up:

CREATE TABLE audio_recordings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by     UUID REFERENCES users(id),
  original_name   VARCHAR(255) NOT NULL,
  storage_path    VARCHAR(500) NOT NULL,
  mime_type       VARCHAR(100) NOT NULL,
  size_bytes      BIGINT NOT NULL,
  duration_sec    FLOAT,
  status          VARCHAR(50) DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'queued', 'transcribing', 'transcribed', 'failed')),
  transcription   TEXT,
  error_message   TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_audio_recordings_project ON audio_recordings(project_id);
CREATE INDEX idx_audio_recordings_status ON audio_recordings(status);
CREATE INDEX idx_audio_recordings_uploader ON audio_recordings(uploaded_by);

-- down:
-- DROP TABLE IF EXISTS audio_recordings CASCADE;
