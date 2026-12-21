"""Settings for the SeatSense website: Django serves every page (landing, live map,
login, register, password reset, admin sign-in). Only the live seat data comes from the
separate FastAPI backend (backend/main.py), which the page's JavaScript talks to.

Everything that changes between the laptop and the server comes from environment
variables, read from django_backend/.env when that file exists (it is git-ignored).
See django_backend/.env.example for the list.
"""
from pathlib import Path
import os

import dj_database_url
from django.contrib.messages import constants as message_constants
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env_bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


def env_list(name: str, default: str = "") -> list[str]:
    return [x.strip() for x in os.environ.get(name, default).split(",") if x.strip()]


DEBUG = env_bool("DEBUG")
SECRET_KEY = os.environ.get("SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError("SECRET_KEY must be set when DEBUG is off")
    SECRET_KEY = "dev-only-not-secret-dev-only-not-secret-0123456789"

ALLOWED_HOSTS = env_list("ALLOWED_HOSTS", "localhost,127.0.0.1")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "accounts",
    "web",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "seatsense_api.urls"
WSGI_APPLICATION = "seatsense_api.wsgi.application"

TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]

# Postgres from DATABASE_URL (local Postgres now, Neon later). Without it: a SQLite file,
# only meant for a quick try.
DATABASES = {"default": dj_database_url.config(
    default=f"sqlite:///{BASE_DIR / 'dev.sqlite3'}", conn_max_age=60)}

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
LOGIN_URL = "/login/"

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kathmandu"
USE_I18N = True
USE_TZ = True

# CSS, JS, icons, the 3D model and the vendored three.js live in web/static/ (no Node,
# no build step). WhiteNoise serves them on the server.
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---- the site ----
# Public address of this site (used inside email links) and of the FastAPI seat backend
# (the pages' JavaScript connects to it; empty = localhost:8000 on localhost, else Render).
SITE_URL = os.environ.get("SITE_URL", "http://localhost:8001").rstrip("/")
SEAT_BACKEND_URL = os.environ.get("SEAT_BACKEND_URL", "").rstrip("/")
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", "")

# ---- rules ----
# Only college accounts can register (Figma: "Only @heraldcollege.edu.np accounts are allowed").
ALLOWED_EMAIL_DOMAIN = os.environ.get("ALLOWED_EMAIL_DOMAIN", "heraldcollege.edu.np").lower()
PASSWORD_RESET_TIMEOUT = 15 * 60          # reset links expire in 15 minutes (Figma "Check email")
VERIFY_EMAIL_MAX_AGE = 24 * 60 * 60       # verify links last a day
AUTH_RATE_LIMIT = int(os.environ.get("AUTH_RATE_LIMIT", "30"))   # form posts per minute per address
BEHIND_PROXY = env_bool("BEHIND_PROXY", not DEBUG)               # Render: use X-Forwarded-For

MESSAGE_TAGS = {message_constants.SUCCESS: "ok", message_constants.ERROR: "bad"}

# ---- email: Resend when RESEND_API_KEY is set, otherwise printed in the server console ----
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "SeatSense <onboarding@resend.dev>")
EMAIL_BACKEND = ("accounts.email_backend.ResendEmailBackend" if RESEND_API_KEY
                 else "django.core.mail.backends.console.EmailBackend")

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {"accounts": {"handlers": ["console"], "level": "INFO"}},
}
