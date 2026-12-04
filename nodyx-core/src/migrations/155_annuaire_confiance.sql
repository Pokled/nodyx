-- Annuaire : seules les instances marquées « de confiance » (par l'admin de
-- l'annuaire, dans Olympus) comptent pour la liste noire partagée du réseau.
-- Une inscription à l'annuaire est ouverte à tous : sans cette marque, une
-- seule instance pouvait faire bloquer une adresse sur tout le réseau.
ALTER TABLE directory_instances ADD COLUMN IF NOT EXISTS trusted BOOLEAN NOT NULL DEFAULT false;
