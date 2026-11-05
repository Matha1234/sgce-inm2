from pathlib import Path
from decouple import config
from datetime import timedelta
# ────────────────────────────────────────────────────────────────────────

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = config('SECRET_KEY')
DEBUG = config('DEBUG', default=True, cast=bool)
ALLOWED_HOSTS = [h.strip() for h in config('ALLOWED_HOSTS', default='localhost,127.0.0.1').split(',') if h.strip()]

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
# W036 : « Oracle does not support unique constraints with conditions ».
# La contrainte conditionnelle uniq_client_nif_par_organisme (Module 12)
# est voulue : elle enforce l'unicite (organisme, NIF) en base sur les
# backends qui supportent les index partiels (dev/CI) et n'est
# volontairement un no-op que sur Oracle, ou le serializer ClientSerializer
# porte la meme regle (verification normalisee scopee a l'organisme, spec
# §6/§8). Une cle unique composite simple etait impossible sur Oracle : elle
# refuserait plusieurs clients sans NIF dans un meme organisme (ORA-00001,
# verifie en test). Silence attendu, conforme au HINT de Django.
SILENCED_SYSTEM_CHECKS = ['models.W036']

# ── CORS ─────────────────────────────────────────────────────────────────
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in config('CORS_ALLOWED_ORIGINS', default=config('FRONTEND_URL', default='http://localhost:5173')).split(',')
    if origin.strip()
]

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
    # P3 : pas de DEFAULT_THROTTLE_CLASSES - les ecrans du SGCE legitimes
    # declenchent des rafales de requetes (tableaux, exports, photos) qu'un
    # seuil global finirait par casser. Ces deux seuils ne visent que les
    # routes publiques d'authentification (apps/utilisateurs/throttling.py).
    'DEFAULT_THROTTLE_RATES': {
        'connexion': config('THROTTLE_CONNEXION', default='15/min'),
        'reinitialisation': config('THROTTLE_REINITIALISATION', default='10/hour'),
        'renouvellement': config('THROTTLE_RENOUVELLEMENT', default='60/min'),
    },
}

# ── API Documentation ─────────────────────────────────────────────────────
SPECTACULAR_SETTINGS = {
    'TITLE': 'SGCFC-INM API',
    'DESCRIPTION': 'Système de Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient — Imprimerie Nationale de Madagascar',
    'VERSION': '1.0.0',
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=2),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=1),
    "ROTATE_REFRESH_TOKENS": False,
}