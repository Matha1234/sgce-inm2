#!/bin/sh
set -e

# Oracle met parfois plusieurs minutes à ouvrir la base après le démarrage du
# PC (ORA-01109). On réessaie au lieu de laisser le conteneur redémarrer en
# boucle (le nombre de redémarrages était monté à 24).
RETRIES=${DB_WAIT_RETRIES:-60}
DELAY=${DB_WAIT_DELAY:-10}
i=1
while true; do
    echo "→ Application des migrations Django (tentative $i/$RETRIES)..."
    if python manage.py migrate --noinput; then
        break
    fi
    if [ "$i" -ge "$RETRIES" ]; then
        echo "✗ Base Oracle indisponible après $RETRIES tentatives."
        exit 1
    fi
    echo "… base indisponible, nouvelle tentative dans ${DELAY}s."
    i=$((i + 1))
    sleep "$DELAY"
done

# Les devis crees avant la correction n'ont pas tous une estimation IA.
# La commande est idempotente : elle ne remplit que les estimations
# manquantes et ne modifie jamais celles deja enregistrees.
# Un echec ne doit pas empecher l'application de demarrer (le detail d'une
# commande reste consultable, seule la section IA serait absente).
echo "→ Rattrapage des estimations IA manquantes..."
if ! python manage.py rattraper_estimations_ia --appliquer; then
    echo "⚠ Rattrapage des estimations IA incomplet ; démarrage poursuivi."
fi

echo "→ Collecte des fichiers statiques..."
python manage.py collectstatic --noinput

# Dimensionnement Gunicorn : 3 processus (le poste cible expose 2 cœurs /
# 4 threads) et 2 threads par processus, pour que les requêtes Oracle et le
# hachage des mots de passe ne se bloquent pas mutuellement. Surchargeable
# par l'environnement sans reconstruire l'image.
WORKERS=${GUNICORN_WORKERS:-3}
THREADS=${GUNICORN_THREADS:-2}
TIMEOUT=${GUNICORN_TIMEOUT:-150}

echo "→ Démarrage de Gunicorn (${WORKERS} workers, ${THREADS} threads)..."
exec gunicorn core.wsgi:application \
    --bind 0.0.0.0:8000 \
    --worker-class gthread \
    --workers "$WORKERS" \
    --threads "$THREADS" \
    --timeout "$TIMEOUT" \
    --graceful-timeout 30 \
    --keep-alive 5 \
    --max-requests 1000 \
    --max-requests-jitter 100
