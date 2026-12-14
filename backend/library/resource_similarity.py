import unicodedata

from django.db.models import F, Func, TextField, Value
from django.db.models.functions import Lower
from rest_framework import serializers
from rest_framework.exceptions import APIException

from .models import Resource
from .text_normalize import FA_TRANSLATION, normalize_fa

# Match the Python normalization in PostgreSQL so resources created before B8
# can be compared without changing stored titles or adding a backfill.
def _comparison_characters():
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


_MARKS, _PUNCTUATION, _WHITESPACE = _comparison_characters()
_SOURCE = "".join(chr(point) for point, replacement in FA_TRANSLATION.items() if replacement is not None)
_TARGET = "".join(chr(replacement) if isinstance(replacement, int) else replacement
                  for replacement in FA_TRANSLATION.values() if replacement is not None)
_REMOVE = "".join(chr(point) for point, replacement in FA_TRANSLATION.items() if replacement is None) + _MARKS
_TITLE_IGNORED = _WHITESPACE + _PUNCTUATION
_ISBN_IGNORED = _WHITESPACE + "-"

MATCH_LIMIT = 5


class SimilarityParams(serializers.Serializer):
    title = serializers.CharField(required=False, max_length=500, allow_blank=True)
    isbn = serializers.CharField(required=False, max_length=20, allow_blank=True)
    exclude = serializers.UUIDField(required=False)

    def validate(self, attrs):
        if not (attrs.get("title") or attrs.get("isbn")):
            raise serializers.ValidationError("عنوان یا شابک را وارد کنید.")
        return attrs


class ResourceEditVersion(serializers.Serializer):
    updated_at = serializers.DateTimeField()


class EditConflict(APIException):
    status_code = 409
    default_code = "edit_conflict"
    default_detail = "این منبع بعد از باز کردن فرم تغییر کرده است."

    def __init__(self, current_updated_at):
        super().__init__()
        self.extra = {"current_updated_at": serializers.DateTimeField().to_representation(current_updated_at)}


def _similarity_expression(field, ignored):
    normalized = Func(F(field), template="NORMALIZE(%(expressions)s, NFKC)", output_field=TextField())
    return Lower(Func(
        normalized, Value(_SOURCE + _REMOVE + ignored), Value(_TARGET),
        function="TRANSLATE", output_field=TextField(),
    ))


def similar_resources(title="", isbn="", exclude=None):
    resources = Resource.objects.filter(is_deleted=False).order_by("-updated_at", "id")
    if exclude is not None:
        resources = resources.exclude(pk=exclude)
    results = {}
    for field, value, ignored in (("title", title, _TITLE_IGNORED), ("isbn", isbn, _ISBN_IGNORED)):
        key = normalize_fa(value).translate(str.maketrans("", "", ignored))
        matches = resources.none()
        if key:
            matches = resources.alias(similarity_key=_similarity_expression(field, ignored)).filter(
                similarity_key=key
            )
        results[f"{field}_matches"] = [
            {"id": str(match["id"]), "title": match["title"], "status": match["status"]}
            for match in matches.values("id", "title", "status")[:MATCH_LIMIT]
        ]
    return results


def resource_warnings(resource):
    matches = similar_resources(resource.title, resource.isbn, exclude=resource.pk)
    return [
        {"code": code, "message": message, "resource_ids": [item["id"] for item in matches[key]]}
        for key, code, message in (
            ("title_matches", "similar_title", "منبعی با عنوان مشابه وجود دارد."),
            ("isbn_matches", "similar_isbn", "منبعی با شابک مشابه وجود دارد."),
        )
        if matches[key]
    ]
