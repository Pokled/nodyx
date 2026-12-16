-- 156 : les rapports de bug envoyés par un jeu (bouton « Signaler un bug »).
-- La porte est FERMÉE par défaut : elle ne s'ouvre que si l'instance pose
-- BUG_REPORTS_ENABLED=true et BUG_REPORTS_KEY. Sur les autres instances, la
-- table reste vide et rien n'apparaît.
-- Rien n'identifie le joueur : ni compte, ni adresse IP, ni nom de machine.
-- La capture est gardée ici (et pas dans /uploads, qui est public) : seule
-- l'administration la lit.

CREATE TABLE IF NOT EXISTS bug_reports (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  code             VARCHAR(16)  NOT NULL UNIQUE,
  status           VARCHAR(12)  NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new', 'seen', 'fixed', 'duplicate')),
  category         VARCHAR(16)  NOT NULL
                     CHECK (category IN ('crash', 'graphics', 'sound', 'performance', 'gameplay', 'text', 'other')),
  frequency        VARCHAR(12)  NOT NULL CHECK (frequency IN ('always', 'sometimes', 'once')),
  title            VARCHAR(120) NOT NULL,
  description      TEXT         NOT NULL,
  steps            TEXT,
  contact          VARCHAR(60),
  game_version     VARCHAR(32)  NOT NULL,
  game             JSONB        NOT NULL DEFAULT '{}'::jsonb,
  system           JSONB        NOT NULL DEFAULT '{}'::jsonb,
  log              TEXT,
  screenshot       BYTEA,
  screenshot_type  VARCHAR(16),
  fixed_in         VARCHAR(32),
  duplicate_of     UUID         REFERENCES bug_reports(id) ON DELETE SET NULL,
  note             TEXT,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bug_reports_status   ON bug_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bug_reports_dup      ON bug_reports (duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bug_reports_version  ON bug_reports (game_version);
