from pathlib import Path
import os
import sys
from dotenv import load_dotenv
from datetime import timedelta


# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / ".env")
PRIVATE_FILE_STORAGE_ROOT = Path(
    os.getenv("PRIVATE_FILE_STORAGE_ROOT", str(BASE_DIR / "private_files"))
)
if not PRIVATE_FILE_STORAGE_ROOT.is_absolute():
    PRIVATE_FILE_STORAGE_ROOT = BASE_DIR / PRIVATE_FILE_STORAGE_ROOT
PRIVATE_FILE_STORAGE_ROOT = PRIVATE_FILE_STORAGE_ROOT.resolve()

MAX_RESOURCE_FILE_SIZE = int(
    os.getenv("MAX_RESOURCE_FILE_SIZE", str(50 * 1024 * 1024))
)
SECRET_KEY = os.getenv("SECRET_KEY")

if not SECRET_KEY:
    raise ValueError("SECRET_KEY is not set")



# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = os.getenv("DEBUG", "False").lower() == "true"

ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("ALLOWED_HOSTS", "127.0.0.1,localhost").split(",")
    if host.strip()
]

# Application definition

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    "django.contrib.postgres",

    "rest_framework",
    "corsheaders",

    "users",
    "library",
    "discussions",
    "articles",
    "rest_framework_simplejwt.token_blacklist",
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

AUTH_USER_MODEL = "users.User"

# Database
# https://docs.djangoproject.com/en/5.2/ref/settings/#databases

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("DB_NAME"),
        "USER": os.getenv("DB_USER"),
        "PASSWORD": os.getenv("DB_PASSWORD"),
        "HOST": os.getenv("DB_HOST", "localhost"),
        "PORT": os.getenv("DB_PORT", "5432"),
    }
}


# Password validation
# https://docs.djangoproject.com/en/5.2/ref/settings/#auth-password-validators

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]


# Internationalization
# https://docs.djangoproject.com/en/5.2/topics/i18n/

LANGUAGE_CODE = 'en-us'

TIME_ZONE = 'UTC'

USE_I18N = True

USE_TZ = True


# Static files (CSS, JavaScript, Images)
# https://docs.djangoproject.com/en/5.2/howto/static-files/

STATIC_URL = 'static/'

# Default primary key field type
# https://docs.djangoproject.com/en/5.2/ref/settings/#default-auto-field

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'


from datetime import timedelta

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ],
    "EXCEPTION_HANDLER": "users.exceptions.custom_exception_handler",
    "DEFAULT_THROTTLE_RATES": {"login": "5/min", "register": "10/hour"},
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=30),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
}

# سقف نرخ درخواست فهرست منابع (قرارداد ۲.۰ بخش ۷)؛ در تست‌ها خاموش است تا تست‌ها قاطی نشوند
TESTING = "test" in sys.argv
RESOURCE_LIST_THROTTLE_RATE = os.getenv("RESOURCE_LIST_THROTTLE_RATE", "120/min")
RESOURCE_TEXT_SEARCH_THROTTLE_RATE = os.getenv("RESOURCE_TEXT_SEARCH_THROTTLE_RATE", "30/min")
RESOURCE_SUGGEST_THROTTLE_RATE = os.getenv("RESOURCE_SUGGEST_THROTTLE_RATE", "60/min")
# پیش‌نمایش (قرارداد ۲.۲)
PREVIEW_PDF_MAX_PAGES = int(os.getenv("PREVIEW_PDF_MAX_PAGES", "5"))
PREVIEW_EPUB_MAX_CHARS = int(os.getenv("PREVIEW_EPUB_MAX_CHARS", "6000"))
PREVIEW_MAX_BYTES = int(os.getenv("PREVIEW_MAX_BYTES", str(20 * 1024 * 1024)))
RESOURCE_PREVIEW_THROTTLE_RATE = os.getenv("RESOURCE_PREVIEW_THROTTLE_RATE", "60/min")
if TESTING:
    RESOURCE_LIST_THROTTLE_RATE = "100000/min"
    RESOURCE_TEXT_SEARCH_THROTTLE_RATE = "100000/min"
    RESOURCE_SUGGEST_THROTTLE_RATE = "100000/min"
    RESOURCE_PREVIEW_THROTTLE_RATE = "100000/min"
# استخراج متن (قرارداد ۲.۰ بخش ۶)
EXTRACTION_MAX_CHARS = int(os.getenv("EXTRACTION_MAX_CHARS", "2000000"))
EXTRACTION_STALE_MINUTES = int(os.getenv("EXTRACTION_STALE_MINUTES", "30"))
EXTRACTION_MIN_TEXT_CHARS = int(os.getenv("EXTRACTION_MIN_TEXT_CHARS", "20"))

# فرانت با blob کار می‌کند و نام فایل را از files[].original_name هم می‌تواند بگیرد (قرارداد ۱.۳)
CORS_EXPOSE_HEADERS = ["Content-Disposition", "X-Preview-Pages", "X-Preview-Total-Pages"]
