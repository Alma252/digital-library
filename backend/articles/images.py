from io import BytesIO

from PIL import Image, ImageOps
from rest_framework import serializers

from library.cover_storage import COVER_FORMATS, MAX_COVER_BYTES, MAX_COVER_PIXELS


def encode_image(upload):
    if upload.size > MAX_COVER_BYTES:
        raise serializers.ValidationError("حجم تصویر نباید بیشتر از ۵ مگابایت باشد.")
    try:
        with Image.open(upload, formats=COVER_FORMATS) as source:
            if source.width * source.height > MAX_COVER_PIXELS:
                raise serializers.ValidationError("تصویر باید حداکثر ۲۰ مگاپیکسل باشد.")
            source.load()
            image = ImageOps.exif_transpose(source)
            mode = "RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB"
            image = image.convert(mode)
            image.info.clear()
            image.thumbnail((1600, 1200), Image.Resampling.LANCZOS)
            large = BytesIO()
            image.save(large, "WEBP", quality=86)
            image.thumbnail((480, 480), Image.Resampling.LANCZOS)
            small = BytesIO()
            image.save(small, "WEBP", quality=80)
            return {"large": large.getvalue(), "thumbnail": small.getvalue()}
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise serializers.ValidationError("یک تصویر سالم JPG، PNG یا WebP انتخاب کنید.") from exc
