-- 149 : le module Créations, socle (lot C1, SPECS/NODYX_CREATIONS_CDC.md).
--
-- Un membre présente ce qu'il fabrique : un jeu, un pack 3D, une musique, un outil, sa chaîne.
-- Rien n'est écrit en dur pour le jeu vidéo : les types, les outils, les besoins et les champs
-- en plus sont un réglage de l'instance (instance_settings « creations_config », validé par le
-- cœur). Une fiche garde la CLÉ et le LIBELLÉ de ce qu'elle a choisi : un réglage renommé ou
-- retiré plus tard n'efface rien.
--
-- Le module est ÉTEINT par défaut (décision D-C7) : aucune instance ne change de comportement
-- tant que son admin ne l'allume pas. Les contraintes doublent les contrôles du code (défense
-- en profondeur : une écriture directe en base ne peut pas dépasser les limites).

INSERT INTO modules (id, family, enabled) VALUES ('creations', 'community', false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS creations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id  UUID NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  author_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug          VARCHAR(100) NOT NULL,

  -- L'essentiel
  type_key      VARCHAR(24)  NOT NULL,
  type_label    VARCHAR(40)  NOT NULL,
  title         VARCHAR(80)  NOT NULL,
  pitch         VARCHAR(160) NOT NULL DEFAULT '',
  status        VARCHAR(10)  NOT NULL DEFAULT 'idea'
                CHECK (status IN ('idea', 'dev', 'demo', 'released')),
  tool          VARCHAR(40)  NOT NULL DEFAULT '',
  studio        VARCHAR(60)  NOT NULL DEFAULT '',

  -- Les images : des fichiers de la médiathèque de l'instance (/uploads/...), jamais un site tiers
  cover_url     VARCHAR(300) NOT NULL DEFAULT '',
  screenshots   TEXT[]       NOT NULL DEFAULT '{}' CHECK (cardinality(screenshots) <= 8),
  video_url     VARCHAR(500) NOT NULL DEFAULT '',

  -- Où le trouver (https seulement, vérifié par le cœur)
  try_url       VARCHAR(500) NOT NULL DEFAULT '',
  steam_url     VARCHAR(500) NOT NULL DEFAULT '',
  channel_url   VARCHAR(500) NOT NULL DEFAULT '',
  links         JSONB        NOT NULL DEFAULT '[]'
                CHECK (jsonb_typeof(links) = 'array' AND jsonb_array_length(links) <= 8),

  -- Ce que tu cherches
  needs         TEXT[]       NOT NULL DEFAULT '{}' CHECK (cardinality(needs) <= 20),
  need_other    VARCHAR(80)  NOT NULL DEFAULT '',
  terms         VARCHAR(14)  NOT NULL DEFAULT ''
                CHECK (terms IN ('', 'volunteer', 'revenue_share', 'paid')),

  -- Champs en plus de l'admin : { "<id>": { "name": "...", "values": ["..."] } }
  extra         JSONB        NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(extra) = 'object'),

  -- Vie de la fiche. draft : visible de son auteur seulement. held : retenue par OctoGuard
  -- (lot C2). removed : retirée par la modération (motif gardé pour l'auteur).
  state         VARCHAR(10)  NOT NULL DEFAULT 'draft'
                CHECK (state IN ('draft', 'published', 'held', 'removed')),
  removed_reason VARCHAR(200) NOT NULL DEFAULT '',
  thread_id     UUID REFERENCES threads(id) ON DELETE SET NULL,
  published_at  TIMESTAMPTZ,
  advanced_at   TIMESTAMPTZ,                 -- dernière avancée : clé de tri de la vitrine
  featured_at   TIMESTAMPTZ,                 -- création de la semaine (choisie par un admin)
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  UNIQUE (community_id, slug),
  -- Une fiche publiée a toujours une date d'avancée : le tri et le curseur de la liste en dépendent
  CONSTRAINT creations_published_advanced CHECK (state <> 'published' OR advanced_at IS NOT NULL)
);

-- La liste publique : les fiches publiées, la plus récemment avancée d'abord
CREATE INDEX IF NOT EXISTS idx_creations_public
  ON creations (community_id, advanced_at DESC, id DESC) WHERE state = 'published';
-- « Mes créations » et la limite par membre
CREATE INDEX IF NOT EXISTS idx_creations_author ON creations (author_id, updated_at DESC);
