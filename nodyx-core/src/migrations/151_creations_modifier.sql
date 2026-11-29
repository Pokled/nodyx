-- 151 : modifier une fiche création publiée (lot C2a-2, SPECS/NODYX_CREATIONS_CDC.md § 8.1).
--
-- 1. Une modification retenue par OctoGuard attend dans la file (type « creation_edit ») :
--    la version publiée reste en ligne, la nouvelle n'est appliquée qu'à l'approbation.
-- 2. Quand l'auteur répond dans le sujet lié à sa fiche, la fiche remonte dans la vitrine :
--    une recherche par sujet à chaque réponse du forum. Index partiel (seules les fiches
--    publiées avec un sujet), pour que cette recherche ne parcoure jamais la table.

BEGIN;
ALTER TABLE octoguard_held DROP CONSTRAINT IF EXISTS octoguard_held_kind_check;
ALTER TABLE octoguard_held ADD CONSTRAINT octoguard_held_kind_check
  CHECK (kind IN ('chat', 'post', 'thread', 'post_edit', 'creation', 'creation_edit'));
COMMIT;

CREATE INDEX IF NOT EXISTS idx_creations_thread
  ON creations (thread_id) WHERE thread_id IS NOT NULL AND state = 'published';
