import logging
import re
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

MAX_AVATAR_BYTES = 2 * 1024 * 1024
MAX_AVATAR_PIXELS = 20_000_000
AVATAR_FORMATS = ("JPEG", "PNG", "WEBP")
AVATAR_KEY = re.compile(r"avatars/[a-f0-9]{32}\.webp")


def is_avatar_key(key):
    return bool(key and AVATAR_KEY.fullmatch(key))


def avatar_path(key):
    root = Path(settings.PRIVATE_FILE_STORAGE_ROOT).resolve()
    directory = (root / "avatars").resolve()
    if not directory.is_relative_to(root) or not is_avatar_key(key):
        raise ValueError("Invalid avatar path")
    path = directory / Path(key).name
    if path.is_symlink():
        raise ValueError("Invalid avatar path")
    return path


def encode_avatar(upload):
    with Image.open(upload, formats=AVATAR_FORMATS) as source:
        if source.width * source.height > MAX_AVATAR_PIXELS:
            raise ValueError("Avatar dimensions are too large")
        image = ImageOps.exif_transpose(source)
        image.thumbnail((400, 400))
        result = BytesIO()
        image.convert("RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB").save(
            result, format="WEBP", quality=86,
        )
        return result.getvalue()


def store_avatar(content):
    key = f"avatars/{uuid4().hex}.webp"
    path = avatar_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    file = path.open("xb")
    try:
        with file:
            file.write(content)
    except OSError:
        remove_avatar(key)
        raise
    return key


def remove_avatar(key):
    if is_avatar_key(key):
        try:
            avatar_path(key).unlink(missing_ok=True)
        except (OSError, ValueError, RuntimeError):
            logger.exception("Could not remove avatar %s", key)
