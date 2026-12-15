import unicodedata

from django.db.models import F, Func, TextField, Value
from django.db.models.functions import Lower

from .text_normalize import FA_TRANSLATION


# Match the Python normalization in PostgreSQL so resources created before B8
# can be compared without changing stored titles or adding a backfill.
def _normalization_characters():
    marks, punctuation, whitespace = [], [], []
    for character in map(chr, range(0x110000)):
        category = unicodedata.category(character)
        if category == "Mn":
            marks.append(character)
        if category.startswith("P"):
            punctuation.append(character)
        if character.isspace():
            whitespace.append(character)
    return "".join(marks), "".join(punctuation), "".join(whitespace)


_MARKS, PUNCTUATION, WHITESPACE = _normalization_characters()
_SOURCE = "".join(chr(point) for point, replacement in FA_TRANSLATION.items() if replacement is not None)
_TARGET = "".join(chr(replacement) if isinstance(replacement, int) else replacement
                  for replacement in FA_TRANSLATION.values() if replacement is not None)
_REMOVE = "".join(chr(point) for point, replacement in FA_TRANSLATION.items() if replacement is None) + _MARKS


def normalized_expression(field, *, ignored=""):
    normalized = Func(F(field), template="NORMALIZE(%(expressions)s, NFKC)", output_field=TextField())
    whitespace = "" if ignored else WHITESPACE
    return Lower(Func(
        normalized, Value(_SOURCE + whitespace + _REMOVE + ignored),
        Value(_TARGET + " " * len(whitespace)),
        function="TRANSLATE", output_field=TextField(),
    ))
