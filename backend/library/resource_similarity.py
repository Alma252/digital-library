from rest_framework import serializers
from rest_framework.exceptions import APIException

from . import access
from .models import Resource
from .sql_normalize import PUNCTUATION, WHITESPACE, normalized_expression
from .text_normalize import normalize_fa

TITLE_IGNORED = WHITESPACE + PUNCTUATION
ISBN_IGNORED = WHITESPACE + "-"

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


def similar_resources(title="", isbn="", exclude=None, ctx=None):
    resources = Resource.objects.filter(is_deleted=False).order_by("-updated_at", "id")
    if ctx is not None:
        resources = resources.filter(access.listing_q(ctx)).distinct()
    if exclude is not None:
        resources = resources.exclude(pk=exclude)
    results = {}
    for field, value, ignored in (("title", title, TITLE_IGNORED), ("isbn", isbn, ISBN_IGNORED)):
        key = normalize_fa(value).translate(str.maketrans("", "", ignored))
        matches = resources.none()
        if key:
            matches = resources.alias(similarity_key=normalized_expression(field, ignored=ignored)).filter(
                similarity_key=key
            )
        results[f"{field}_matches"] = [
            {"id": str(match["id"]), "title": match["title"], "status": match["status"]}
            for match in matches.values("id", "title", "status")[:MATCH_LIMIT]
        ]
    return results


def resource_warnings(resource, ctx=None):
    return similarity_warnings(resource.title, resource.isbn, exclude=resource.pk, ctx=ctx)


def similarity_warnings(title, isbn, *, exclude=None, ctx=None):
    matches = similar_resources(title, isbn, exclude=exclude, ctx=ctx)
    return [
        {"code": code, "message": message, "resource_ids": [item["id"] for item in matches[key]]}
        for key, code, message in (
            ("title_matches", "similar_title", "منبعی با عنوان مشابه وجود دارد."),
            ("isbn_matches", "similar_isbn", "منبعی با شابک مشابه وجود دارد."),
        )
        if matches[key]
    ]
