-- 150 : une fiche création peut être RETENUE par OctoGuard (lot C2a, SPECS/NODYX_CREATIONS_CDC.md § 8.1).
--
-- La fiche retenue attend dans la file que l'équipe utilise déjà (« À relire »), comme un
-- message ou un sujet. Approuver la publie (la fiche et son sujet lié, tout ou rien) ; refuser
-- ou laisser expirer la remet en brouillon. L'identifiant de la fiche est dans payload.
--
-- On élargit la liste fermée des types ; rien d'autre ne change (les lignes existantes restent
-- valides). Nom de la contrainte vérifié sur nodyx.org et polygone le 28/11 : octoguard_held_kind_check.

BEGIN;
ALTER TABLE octoguard_held DROP CONSTRAINT IF EXISTS octoguard_held_kind_check;
ALTER TABLE octoguard_held ADD CONSTRAINT octoguard_held_kind_check
  CHECK (kind IN ('chat', 'post', 'thread', 'post_edit', 'creation'));
COMMIT;
