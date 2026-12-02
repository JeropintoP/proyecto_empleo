-- =====================================================================
-- 010 - Preferencias de busqueda por persona
-- Idempotente:
--   docker compose exec -T db psql -U empleo -d proyecto_empleo < db/init/010_preferencias_busqueda.sql
--
-- todo_pais:         TRUE = busca en todo Colombia; no se penaliza ninguna ciudad.
-- anios_tolerancia:  cuantos anios MAS de experiencia (en su area) acepta que pida una vacante.
--                    Si la vacante pide mas que eso, el puntaje queda bajo (la vacante sigue apareciendo).
--                    NULL = sin limite (solo la resta normal por diferencia de anios).
-- =====================================================================
ALTER TABLE perfiles ADD COLUMN IF NOT EXISTS todo_pais        BOOLEAN      NOT NULL DEFAULT FALSE;
ALTER TABLE perfiles ADD COLUMN IF NOT EXISTS anios_tolerancia NUMERIC(3,1) CHECK (anios_tolerancia BETWEEN 0 AND 10);
