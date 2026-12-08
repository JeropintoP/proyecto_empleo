-- =====================================================================
-- 011 - Antiguedad maxima de las vacantes
-- Idempotente:
--   docker compose exec -T db psql -U empleo -d proyecto_empleo < db/init/011_antiguedad_vacantes.sql
--
-- Las vacantes publicadas hace mas de dias_maximos_vacante dias no se guardan (los agregadores como
-- Jooble y Careerjet devuelven ofertas viejas que suelen estar cerradas).
-- =====================================================================
INSERT INTO parametros (clave, valor, descripcion) VALUES
    ('dias_maximos_vacante', '30', 'No guardar vacantes publicadas hace mas de estos dias')
ON CONFLICT (clave) DO NOTHING;
