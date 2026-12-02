#!/usr/bin/env bash
# Pasa TODOS los datos de la app (usuarios, perfiles con su CV, vacantes, estados, empresas,
# parametros) de una instalacion a otra, p. ej. del Fedora al servidor en la nube.
#
# 1) En el equipo de ORIGEN (Fedora), dentro de la carpeta del proyecto:
#      ./deploy/migrar_datos.sh exportar
#    -> crea ~/proyecto_empleo_datos_FECHA.dump
#
# 2) Copiarlo al servidor:
#      scp ~/proyecto_empleo_datos_FECHA.dump ubuntu@IP_DEL_SERVIDOR:~
#
# 3) En el SERVIDOR, con la app ya instalada (docker compose up -d), dentro de la carpeta del proyecto:
#      ./deploy/migrar_datos.sh importar ~/proyecto_empleo_datos_FECHA.dump
#    -> reemplaza los datos del servidor por los del archivo.
#
# El archivo contiene datos personales (hojas de vida): borrelo de ambos equipos al terminar.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env; set +a

case "${1:-}" in
  exportar)
    ARCHIVO="$HOME/proyecto_empleo_datos_$(date +%F).dump"
    docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner -Fc > "$ARCHIVO"
    chmod 600 "$ARCHIVO"
    echo "Exportado: $ARCHIVO ($(du -h "$ARCHIVO" | cut -f1))"
    echo "Copielo al servidor con: scp $ARCHIVO ubuntu@IP_DEL_SERVIDOR:~"
    ;;
  importar)
    ARCHIVO="${2:?Uso: $0 importar ARCHIVO.dump}"
    [ -f "$ARCHIVO" ] || { echo "No existe $ARCHIVO"; exit 1; }
    read -r -p "Esto REEMPLAZA todos los datos de esta instalacion. Escriba SI para continuar: " ok
    [ "$ok" = "SI" ] || { echo "Cancelado."; exit 1; }
    docker compose stop api worker
    docker compose exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
      --clean --if-exists --no-owner --single-transaction --exit-on-error < "$ARCHIVO"
    docker compose start api worker
    echo "Importado. Conteo de registros:"
    docker compose exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
      SELECT (SELECT count(*) FROM usuarios) AS usuarios, (SELECT count(*) FROM perfiles) AS perfiles,
             (SELECT count(*) FROM vacantes) AS vacantes, (SELECT count(*) FROM coincidencias) AS coincidencias,
             (SELECT count(*) FROM empresas) AS empresas;"
    ;;
  *)
    echo "Uso: $0 exportar | importar ARCHIVO.dump"; exit 1 ;;
esac
