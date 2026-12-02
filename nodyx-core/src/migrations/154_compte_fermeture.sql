-- Supprimer son compte (CDC « Mon compte », lot B, décisions de Jonathan du 02/12/2026).
-- Jour 0 : le compte est FERMÉ (deletion_requested_at) ; il quitte la communauté, son
-- adhésion est gardée telle quelle (closing_membership) pour la lui rendre s'il revient
-- dans les 7 jours. Jour 7 : effacement (deleted_at), lot suivant.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS closing_membership JSONB;

-- La passe d'effacement ne lit que les comptes en attente.
CREATE INDEX IF NOT EXISTS idx_users_deletion_pending
  ON users (deletion_requested_at) WHERE deletion_requested_at IS NOT NULL AND deleted_at IS NULL;
