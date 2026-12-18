import logging
import re
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.urls import reverse
from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

MAX_COVER_BYTES = 5 * 1024 * 1024
MAX_COVER_PIXELS = 20_000_000
COVER_FORMATS = ("JPEG", "PNG", "WEBP")
COVER_KEY = re.compile(r"covers/[a-f0-9]{32}\.webp")


def is_cover_key(key):
    return bool(key and COVER_KEY.fullmatch(key))


def cover_url(resource):
    if not is_cover_key(resource.cover_image):
        return None
    version = Path(resource.cover_image).stem
    return f"{reverse('resource-cover', args=[resource.pk])}?v={version}"


def cover_path(key):
    root = Path(settings.PRIVATE_FILE_STORAGE_ROOT).resolve()
    directory = (root / "covers").resolve()
    if not directory.is_relative_to(root) or not is_cover_key(key):
        raise ValueError("Invalid resource cover path")
    path = directory / Path(key).name
    if path.is_symlink():
        raise ValueError("Invalid resource cover path")
    return path


def encode_cover(upload):
    with Image.open(upload, formats=COVER_FORMATS) as source:
        if source.width * source.height > MAX_COVER_PIXELS:
            raise ValueError("Cover dimensions are too large")
        image = ImageOps.exif_transpose(source)
        image.thumbnail((800, 1200))
        result = BytesIO()
        image.convert("RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB").save(
            result, format="WEBP", quality=86,
        )
        return result.getvalue()


def store_cover(content):
    key = f"covers/{uuid4().hex}.webp"
    path = cover_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    file = path.open("xb")
    try:
        with file:
            file.write(content)
    except OSError:
        remove_cover(key)
        raise
    return key


def remove_cover(key):
    if is_cover_key(key):
        try:
            cover_path(key).unlink(missing_ok=True)
        except (OSError, ValueError, RuntimeError):
            logger.exception("Could not remove resource cover %s", key)
