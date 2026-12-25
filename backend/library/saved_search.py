from django.http import QueryDict
from rest_framework.exceptions import ValidationError

from .models import Resource
from .search import ResourceListFilterBackend
from .text_normalize import normalize_fa

QUERY_KEYS = {
    "search", "category", "tag", "language", "file_type", "in_text",
    "calendar", "year_from", "year_to", "accessible", "ordering",
}
MAX_SAVED_SEARCHES = 20


def clean_name(raw):
    if not isinstance(raw, str):
        raise ValidationError({"name": ["نام جست‌وجو باید متن باشد."]})
    name = raw.strip()
    if not name or len(name) > 100 or not normalize_fa(name):
        raise ValidationError({"name": ["نام جست‌وجو باید ۱ تا ۱۰۰ نویسه باشد."]})
    return name, normalize_fa(name)


def _id_list(value, field):
    if not isinstance(value, list) or not value:
        raise ValidationError({field: ["باید آرایه‌ای از شناسه باشد."]})
    ids = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int):
            raise ValidationError({field: ["شناسه باید عدد صحیح باشد."]})
        ids.append(item)
    return ids


def normalize_query(raw):
    if not isinstance(raw, dict):
        raise ValidationError({"query": ["پارامترهای جست‌وجو باید یک شیء باشد."]})
    unknown = sorted(set(raw) - QUERY_KEYS)
    if unknown:
        raise ValidationError({"query": ["کلید ناشناخته: " + "، ".join(unknown)]})

    query = {}
    if "search" in raw and raw["search"] not in (None, ""):
        if not isinstance(raw["search"], str):
            raise ValidationError({"search": ["عبارت جست‌وجو باید متن باشد."]})
        query["search"] = raw["search"].strip()
    for field in ("category", "tag"):
        if field in raw and raw[field] not in (None, []):
            query[field] = _id_list(raw[field], field)
    for field in ("language", "file_type", "calendar", "ordering"):
        if field in raw and raw[field] not in (None, ""):
            if not isinstance(raw[field], str):
                raise ValidationError({field: ["مقدار باید متن باشد."]})
            query[field] = raw[field].strip()
    if query.get("file_type") and query["file_type"] not in ("pdf", "epub"):
        raise ValidationError({"file_type": ["نوع فایل باید pdf یا epub باشد."]})
    if query.get("language") and len(query["language"]) > 10:
        raise ValidationError({"language": ["زبان نامعتبر است."]})
    for field in ("year_from", "year_to"):
        if field in raw and raw[field] not in (None, ""):
            if isinstance(raw[field], bool) or not isinstance(raw[field], int):
                raise ValidationError({field: ["سال باید عدد صحیح باشد."]})
            query[field] = raw[field]
    for field in ("in_text", "accessible"):
        if field in raw and raw[field] not in (None, ""):
            if raw[field] not in (True, False, "true", "false"):
                raise ValidationError({field: ["مقدار باید true یا false باشد."]})
            query[field] = raw[field] is True or raw[field] == "true"

    meaningful = any(
        query.get(key) for key in ("search", "category", "tag", "language", "file_type", "calendar", "year_from", "year_to")
    ) or query.get("in_text") is True or query.get("accessible") is True
    if not meaningful:
        raise ValidationError({"query": ["دست‌کم یک فیلتر جست‌وجو لازم است."]})
    return query


def query_dict(query):
    params = QueryDict(mutable=True)
    for key, value in query.items():
        if key in ("category", "tag"):
            params.setlist(key, [str(item) for item in value])
        elif isinstance(value, bool):
            params[key] = "true" if value else "false"
        else:
            params[key] = str(value)
    return params


def validate_against_list(request, query):
    """همان اعتبارسنجی فهرست منابع را روی پارامترهای ذخیره‌شده اجرا می‌کند."""
    original = request._request.GET
    request._request.GET = query_dict(query)
    try:
        ResourceListFilterBackend().filter_queryset(
            request, Resource.objects.none(), type("View", (), {"action": "list"})(),
        )
    finally:
        request._request.GET = original
