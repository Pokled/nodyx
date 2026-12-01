-- Membres en live (lot L10, décision D-E4) : un point rouge et le lien du direct à côté du pseudo,
-- dans la liste des membres. SEULEMENT si le membre l'active (live_share, éteint par défaut) et s'il a
-- relié son compte Twitch (users.twitch_login). L'admin peut tout éteindre avec le module « members-live ».
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS live_share BOOLEAN NOT NULL DEFAULT false;

-- Allumé par défaut : rien ne s'affiche tant qu'aucun membre n'a choisi de montrer son live.
INSERT INTO modules (id, family, enabled) VALUES ('members-live', 'integration', true)
ON CONFLICT (id) DO NOTHING;

-- La recherche toutes les 2 minutes ne lit que les membres qui l'ont activé.
CREATE INDEX IF NOT EXISTS idx_user_profiles_live_share ON user_profiles (user_id) WHERE live_share;
