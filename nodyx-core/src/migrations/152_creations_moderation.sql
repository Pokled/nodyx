-- 152 : retirer une fiche création avec un motif, et la création de la semaine (lot C4b,
-- SPECS/NODYX_CREATIONS_CDC.md § 4).
--
-- Le motif d'un retrait vient de la liste FERMÉE des signalements (spam, harcèlement, haine,
-- illégal, autre), déjà connue des membres ; une précision facultative va dans removed_reason.
-- Un retrait se défait en un clic (« Remettre en ligne »).
--
-- La création de la semaine : featured_at existe depuis 149 ; une seule à la fois (le cœur
-- retire la précédente dans la même requête). L'index sert à la retrouver sans parcourir la table.

ALTER TABLE creations ADD COLUMN IF NOT EXISTS removed_category VARCHAR(12) NOT NULL DEFAULT ''
  CHECK (removed_category IN ('', 'spam', 'harassment', 'hate', 'illegal', 'other'));

CREATE INDEX IF NOT EXISTS idx_creations_featured
  ON creations (community_id, featured_at DESC) WHERE featured_at IS NOT NULL;
