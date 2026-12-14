"""Verificacion diaria de vacantes abiertas.

Una vacante se marca como cerrada cuando:
  - su enlace responde 404 o 410, o
  - la pagina muestra un aviso de oferta cerrada, o
  - lleva DIAS_SIN_VER dias sin aparecer en ninguna fuente (regla de antiguedad).

Corre en cada busqueda (cada 3 h) y revisa primero lo que la persona ve: las vacantes de
"Por aplicar" que nunca se han verificado, de mayor a menor puntaje. Cada vacante se vuelve a
revisar como maximo una vez cada 20 horas. Que una vacante siga llegando por un agregador
(Jooble, Careerjet) NO prueba que siga abierta: los agregadores repiten ofertas cerradas.
Si el portal bloquea la consulta (403, 429, 999 de LinkedIn), no se concluye nada y se reintenta.
"""
import logging
import re
import time

import httpx
from sqlalchemy import text

from app.db import sesion_transaccion
from worker.recolectores_api import nuevo_cliente

log = logging.getLogger("worker.verificador")

DIAS_SIN_VER = 45         # cierre por antiguedad
LIMITE_POR_CORRIDA = 40   # consultas por corrida (8 corridas al dia; cortesia con los portales)
PAUSA_SEGUNDOS = 1.5

AVISOS_CERRADA = re.compile(
    r"ya no (est[aá] disponible|acepta (postulaciones|solicitudes))"
    r"|oferta (ha sido )?(cerrada|finalizada|vencida|expirada|caducada)"
    r"|vacante (cerrada|finalizada|no disponible)"
    r"|no longer accepting applications"
    r"|this job is no longer available",
    re.I,
)

CABECERAS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
                  "Chrome/130.0 Safari/537.36",
    "Accept-Language": "es-CO,es;q=0.9",
}


def _solo_publicas(req: httpx.Request) -> None:
    """Las URL vienen de correos y portales externos: nunca consultar la red interna del servidor."""
    from worker.empresas import validar_url_publica
    validar_url_publica(str(req.url))


def estado_enlace(cliente: httpx.Client, url: str) -> str:
    """Devuelve 'abierta', 'cerrada' o 'desconocido'."""
    try:
        r = cliente.get(url)
    except Exception:  # error de red o direccion no publica (bloqueada por _solo_publicas)
        return "desconocido"
    if r.status_code in (404, 410):
        return "cerrada"
    if r.status_code != 200:
        return "desconocido"
    return "cerrada" if AVISOS_CERRADA.search(r.text[:300_000]) else "abierta"


def verificar(cliente: httpx.Client | None = None, pausa: float = PAUSA_SEGUNDOS) -> dict:
    resultado = {"revisadas": 0, "cerradas": 0, "cerradas_antiguedad": 0, "sin_respuesta": 0}

    with sesion_transaccion() as s:
        resultado["cerradas_antiguedad"] = s.execute(
            text("""UPDATE vacantes SET abierta = FALSE, cerrada_en = now()
                     WHERE abierta AND ultima_vez_vista < now() - make_interval(days => :d)"""),
            {"d": DIAS_SIN_VER},
        ).rowcount
        # Primero lo que la persona ve en "Por aplicar" (nunca verificado y de mayor puntaje)
        pendientes = s.execute(
            text("""SELECT v.id, v.url
                      FROM vacantes v
                      LEFT JOIN coincidencias c ON c.vacante_id = v.id
                           AND c.estado IN ('nueva', 'vista', 'guardada')
                      LEFT JOIN usuarios u ON u.id = c.usuario_id AND u.activo
                     WHERE v.abierta
                       -- Careerjet: su enlace es de rastreo de clics; visitarlo con un robot cuenta como
                       -- clic falso y puede costar la cuenta. No se verifica, se usa "Buscar oferta".
                       AND v.url NOT LIKE 'https://jobviewtrack.com/%'
                       AND (v.verificada_en IS NULL OR v.verificada_en < now() - interval '20 hours')
                     GROUP BY v.id, v.url, v.verificada_en
                     ORDER BY bool_or(u.id IS NOT NULL) DESC, v.verificada_en NULLS FIRST,
                              max(c.puntaje) DESC NULLS LAST
                     LIMIT :n"""),
            {"n": LIMITE_POR_CORRIDA},
        ).all()

    propio = cliente is None
    cliente = cliente or nuevo_cliente(headers=CABECERAS, timeout=20, follow_redirects=True,
                                      event_hooks={"request": [_solo_publicas]})
    try:
        for i, (vacante_id, url) in enumerate(pendientes):
            if i and pausa:
                time.sleep(pausa)
            estado = estado_enlace(cliente, url)
            resultado["revisadas"] += 1
            if estado == "desconocido":
                resultado["sin_respuesta"] += 1
                continue
            with sesion_transaccion() as s:
                s.execute(
                    text("""UPDATE vacantes
                               SET verificada_en = now(),
                                   abierta = :abierta,
                                   cerrada_en = CASE WHEN :abierta THEN NULL ELSE now() END
                             WHERE id = :id"""),
                    {"id": vacante_id, "abierta": estado == "abierta"},
                )
            if estado == "cerrada":
                resultado["cerradas"] += 1
    finally:
        if propio:
            cliente.close()

    log.info("Verificacion: %s", resultado)
    return resultado
