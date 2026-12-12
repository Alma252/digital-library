import re
import unicodedata

_CHAR_MAP = str.maketrans({
    "ي": "ی", "ى": "ی", "ك": "ک", "ة": "ه", "أ": "ا", "إ": "ا", "ؤ": "و",
    "ـ": None, "\u200c": None, "\u200d": None,
})
_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "0123456789" * 2)


def normalize_fa(text):
    """نرمال‌سازی فقط برای جست‌وجو؛ متن اصلی ذخیره‌شده هرگز با آن عوض نمی‌شود."""
    if not text:
        return ""
    text = unicodedata.normalize("NFKC", str(text))
    text = text.translate(_CHAR_MAP).translate(_DIGITS)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return re.sub(r"\s+", " ", text).strip().lower()