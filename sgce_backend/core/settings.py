from pathlib import Path
from decouple import config
from datetime import timedelta
# ────────────────────────────────────────────────────────────────────────

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = config('SECRET_KEY')
DEBUG = config('DEBUG', default=True, cast=bool)
ALLOWED_HOSTS = [h.strip() for h in config('ALLOWED_HOSTS', default='localhost,127.0.0.1').split(',') if h.strip()]

# Durée d'une journée ouvrée, exprimée en minutes. Sert uniquement à convertir
# le temps de fabrication calculé depuis les opérations du catalogue en jours
# (champ Devis.duree_production). Convention par défaut : 8 heures. Cette
# valeur est purement une unité de conversion : elle ne crée aucune durée
# forfaitaire et ne modifie pas les temps saisis dans le catalogue.
DUREE_JOUR_TRAVAIL_MINUTES = config('DUREE_JOUR_TRAVAIL_MINUTES', default=480, cast=int)

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    # Packages installés
    'rest_framework',
    'corsheaders',
    'drf_spectacular',
    # Apps du projet
    'apps.catalogue',
    'apps.commandes',
    'apps.utilisateurs',
    'apps.facturation',
    'apps.ia',
    'apps.notifications.apps.NotificationsConfig',
    'apps.controle',
    'apps.messagerie',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
    'core.middleware.PresenceMiddleware',
    # Module 12 : piste d'audit des écritures API (jamais de corps ni jeton).
    'core.middleware.JournalisationAuditMiddleware',
]

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'

# ── Base de données Oracle ───────────────────────────────────────────────
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.oracle',
        'NAME': (
            f"(DESCRIPTION="
            f"(ADDRESS=(PROTOCOL=TCP)(HOST={config('ORACLE_HOST')})(PORT={config('ORACLE_PORT')}))"
            f"(CONNECT_DATA=(SERVICE_NAME={config('ORACLE_SERVICE')})))"
        ),
        'USER': config('ORACLE_USER'),
        'PASSWORD': config('ORACLE_PASSWORD'),
        # Réutilise la connexion Oracle entre les requêtes : ouvrir une
        # nouvelle connexion à chaque appel coûtait 0,5 à 3 s sur le poste
        # cible. 0 = ancien comportement (une connexion par requête).
        'CONN_MAX_AGE': config('DB_CONN_MAX_AGE', default=300, cast=int),
        # Vérifie que la connexion réutilisée est toujours vivante (Oracle
        # peut couper une session inactive) avant de l'utiliser.
        'CONN_HEALTH_CHECKS': True,
    }
}
# ────────────────────────────────────────────────────────────────────────

AUTH_USER_MODEL = 'utilisateurs.Utilisateur'

# ── Hachage des mots de passe ────────────────────────────────────────────
# Le PBKDF2 par défaut de Django 5.2 (1 000 000 d'itérations) coûtait 20 à
# 30 s par connexion sur le matériel cible. Le coût est désormais calibré par
# l'environnement (PASSWORD_HASH_ITERATIONS) tout en conservant l'algorithme
# pbkdf2_sha256 : les hashes existants restent vérifiables et sont ré-hachés
# au nouveau coût lors de la première connexion réussie.
PASSWORD_HASH_ITERATIONS = config('PASSWORD_HASH_ITERATIONS', default=100_000, cast=int)
PASSWORD_HASHERS = [
    'core.hashers.IterationsPBKDF2PasswordHasher',
    'django.contrib.auth.hashers.PBKDF2PasswordHasher',
    'django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher',
    'django.contrib.auth.hashers.Argon2PasswordHasher',
    'django.contrib.auth.hashers.BCryptSHA256PasswordHasher',
    'django.contrib.auth.hashers.ScryptPasswordHasher',
]

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'fr-fr'
TIME_ZONE = 'Indian/Antananarivo'
USE_I18N = True
USE_TZ = True

STATIC_ROOT = BASE_DIR / 'staticfiles'

STATIC_URL = 'static/'
MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# ── Checks système ───────────────────────────────────────────────────────
# La correction Oracle du Module 12 n'utilise plus de contrainte
# conditionnelle : l'unicité NIF/STAT est portée par un index unique
# fonctionnel (migration commandes.0019), compatible avec Oracle qui ne gère
# pas les index partiels. Aucun W036 n'est donc plus attendu ; il n'est plus
# masqué, afin que toute future contrainte conditionnelle soit signalée.

# ── CORS ─────────────────────────────────────────────────────────────────
# Le frontend et l'API partagent la même origine en production (nginx sert les
# deux) ; l'authentification repose sur un jeton Bearer, jamais sur un cookie.
# Les valeurs par défaut sont donc fermées : un `.env` local qui ouvre CORS le
# fait explicitement, sans qu'un commentaire inline ne casse la lecture.
def _config_bool(nom, defaut=False):
    """
    Lit un booleen du .env en tolerant un commentaire inline.

    ``python-decouple`` compare la valeur brute : ``True  # commentaire``
    leve « Invalid truth value ». Les fichiers .env locaux du projet
    contiennent ce type de commentaire, d'ou ce nettoyage minimal.
    """
    valeur = config(nom, default=str(defaut))
    valeur = str(valeur).split('#', 1)[0].strip().lower()
    return valeur in {'1', 'true', 'yes', 'on', 'oui'}


CORS_ALLOW_ALL_ORIGINS = _config_bool('CORS_ALLOW_ALL_ORIGINS', False)
CORS_ALLOW_CREDENTIALS = _config_bool('CORS_ALLOW_CREDENTIALS', False)
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in config('CORS_ALLOWED_ORIGINS', default=config('FRONTEND_URL', default='http://localhost:5173')).split(',')
    if origin.strip()
]

# ── Journalisation d'audit (module 12) ───────────────────────────────────
# Trace les POST/PUT/PATCH/DELETE de /api/ (méthode, chemin, statut, auteur,
# IP, durée). Aucun corps, jeton ou mot de passe n'est écrit.
AUDIT_JOURNALISER_MUTATIONS = _config_bool('AUDIT_JOURNALISER_MUTATIONS', True)

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'standard': {
            'format': '[{asctime}] {levelname} {name}: {message}',
            'style': '{',
        },
        'audit': {
            'format': '{asctime} {levelname} {name} {message}',
            'style': '{',
        },
    },
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
            'formatter': 'standard',
        },
        'audit_console': {
            'class': 'logging.StreamHandler',
            'formatter': 'audit',
        },
    },
    # On reprend explicitement les journaux Django par defaut : definir LOGGING
    # remplace toute la configuration, et sans ces entrées les messages INFO de
    # django.server (acces, erreurs applicatives) disparaitraient.
    'loggers': {
        'django': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'django.server': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        'sgce.audit': {
            'handlers': ['audit_console'],
            'level': str(config('AUDIT_LOG_LEVEL', default='INFO')).split('#', 1)[0].strip(),
            'propagate': False,
        },
    },
}

# ── HTTPS derrière Nginx ─────────────────────────────────────────────────
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
CSRF_TRUSTED_ORIGINS = [
    o.strip() for o in config('CSRF_TRUSTED_ORIGINS', default='').split(',') if o.strip()
]

# ── Email (réinitialisation de mot de passe) ──────────────────────────────
# SMTP Gmail par défaut : renseigner EMAIL_HOST_USER / EMAIL_HOST_PASSWORD
# (mot de passe d'application) dans le fichier .env pour un envoi réel.
# En développement sans SMTP, basculer sur le backend console pour afficher
# les emails dans le terminal : EMAIL_BACKEND=...console.EmailBackend
EMAIL_BACKEND = config(
    'EMAIL_BACKEND',
    default='django.core.mail.backends.smtp.EmailBackend',
)
EMAIL_HOST = config('EMAIL_HOST', default='smtp.gmail.com')
EMAIL_PORT = config('EMAIL_PORT', default=587, cast=int)
EMAIL_USE_TLS = config('EMAIL_USE_TLS', default=True, cast=bool)
EMAIL_HOST_USER = config('EMAIL_HOST_USER', default='')
EMAIL_HOST_PASSWORD = config('EMAIL_HOST_PASSWORD', default='')
DEFAULT_FROM_EMAIL = config('DEFAULT_FROM_EMAIL', default='')

# URL publique du frontend, utilisée pour construire le lien de
# réinitialisation envoyé par email.
FRONTEND_URL = config('FRONTEND_URL', default='http://localhost:5173')

# Validité du jeton de réinitialisation (30 minutes).
PASSWORD_RESET_TIMEOUT = 1800

# ── REST Framework ───────────────────────────────────────────────────────
REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
    'DEFAULT_SCHEMA_CLASS': 'drf_spectacular.openapi.AutoSchema',
    # Module 4 (Phase B) : les regles de gestion sont portees par les modeles
    # et s'expriment en django.core.exceptions.ValidationError. Sans cette
    # ligne, un refus metier (RG36 hors bande, prix de revient nul,
    # nomenclature insuffisante, prorata impossible) remontait en exception
    # non interceptee : reponse 500 au lieu d'un 400 lisible par
    # premierMessageErreur(). Voir core/errors.py.
    'EXCEPTION_HANDLER': 'core.errors.exception_handler',
    # P3 : pas de DEFAULT_THROTTLE_CLASSES - les ecrans du GCFCR legitimes
    # declenchent des rafales de requetes (tableaux, exports, photos) qu'un
    # seuil global finirait par casser. Ces deux seuils ne visent que les
    # routes publiques d'authentification (apps/utilisateurs/throttling.py).
    'DEFAULT_THROTTLE_RATES': {
        'connexion': config('THROTTLE_CONNEXION', default='15/min'),
        # Plafond par compte : borne la devinette ciblée répartie sur
        # plusieurs adresses IP (le seuil par IP seul ne suffit pas).
        'connexion_compte': config('THROTTLE_CONNEXION_COMPTE', default='10/min'),
        'reinitialisation': config('THROTTLE_REINITIALISATION', default='10/hour'),
        'renouvellement': config('THROTTLE_RENOUVELLEMENT', default='60/min'),
    },
}

# ── API Documentation ─────────────────────────────────────────────────────
SPECTACULAR_SETTINGS = {
    'TITLE': 'GCFCR-INM API',
    'DESCRIPTION': 'GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale.',
    'VERSION': '1.0.0',
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=2),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=1),
    "ROTATE_REFRESH_TOKENS": False,
}