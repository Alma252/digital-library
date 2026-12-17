import re

from django.conf import settings
from django.contrib.postgres.search import SearchQuery, SearchRank, SearchVector, SearchVectorField
from django.db.models import Case, Exists, F, Func, OuterRef, Q, Subquery, Value, When
from django.db.models.functions import Coalesce
from rest_framework.exceptions import ValidationError
from rest_framework.filters import BaseFilterBackend
from rest_framework.throttling import SimpleRateThrottle

from . import access
from .models import AccessGrant, FileText, FileVersion, Resource
from .search_index import SEARCH_CONFIG
from .text_normalize import normalize_fa

SEARCH_MIN_LENGTH = 2
SEARCH_MAX_LENGTH = 100
YEAR_MIN, YEAR_MAX = 1, 2200
ORDERINGS = {
    "-created_at": ("-created_at", "id"),
    "created_at": ("created_at", "id"),
    "title": ("title", "id"),
    "-title": ("-title", "id"),
}
YEAR_ORDERINGS = ("publication_year", "-publication_year")
ALLOWED_ORDERINGS = ("relevance", *ORDERINGS, *YEAR_ORDERINGS)


def _bool_param(params, key, errors):
    raw = params.get(key)
    if raw is None:
        return False
    if raw not in ("true", "false"):
        errors[key] = ["مقدار باید true یا false باشد."]
        return False
    return raw == "true"


def _year_param(params, key, errors):
    raw = (params.get(key) or "").strip()
    if not raw:
        return None
    valid = (
        raw.isascii() and raw.isdigit() and len(raw) <= 4 and YEAR_MIN <= int(raw) <= YEAR_MAX
    )
    if not valid:
        errors[key] = [f"سال باید عددی بین {YEAR_MIN} و {YEAR_MAX} باشد."]
        return None
    return int(raw)


def build_search_query(raw, errors):
    if not SEARCH_MIN_LENGTH <= len(raw) <= SEARCH_MAX_LENGTH:
        errors["search"] = [
            f"عبارت جست‌وجو باید بین {SEARCH_MIN_LENGTH} و {SEARCH_MAX_LENGTH} نویسه باشد."
        ]
        return None
    terms = list(dict.fromkeys(re.findall(r"\w+", normalize_fa(raw))))
    if not terms:
        errors["search"] = ["عبارت جست‌وجو باید حداقل یک کلمه معتبر داشته باشد."]
        return None
    # همه‌ی کلمه‌ها باید پیدا شوند و هرکدام پیشوند یک کلمه‌ی نمایه هم می‌تواند باشد
    quoted = ["'{}':*".format(t.replace("\\", "\\\\").replace("'", "''")) for t in terms]
    return SearchQuery(" & ".join(quoted), search_type="raw", config=SEARCH_CONFIG)


def operation_q(ctx, operations):
    """منابعی که کاربر دست‌کم یکی از عملیات درخواستی را روی آن‌ها مجاز است.

    فقط روی queryset ای که از قبل برای این کاربر قابل‌دیدن است اعمال می‌شود.
    """
    if ctx.is_staff:
        return Q()
    policy = Resource.AccessPolicy
    q = Q(access_policy=policy.PUBLIC)
    if ctx.role is None:
        return q
    q |= Q(access_policy=policy.REGISTERED)
    covered = Q()
    if ctx.sub_resource_ids:
        covered |= Q(id__in=ctx.sub_resource_ids)
    if ctx.sub_category_ids:
        covered |= Q(categories__id__in=ctx.sub_category_ids)
    if covered:
        q |= Q(access_policy=policy.SUBSCRIPTION) & covered
    resource_ids = {r for r, _, op in ctx.grants if r is not None and op in operations}
    category_ids = {c for _, c, op in ctx.grants if c is not None and op in operations}
    if resource_ids:
        q |= Q(id__in=resource_ids)
    if category_ids:
        q |= Q(categories__id__in=category_ids)
    if ctx.is_scoped:
        q |= access.manageable_q(ctx)
    return q


def _apply_search(queryset, query, *, in_text, relevance, request):
    queryset = queryset.annotate(metadata_match=Q(search_vector=query))
    metadata_rank = SearchRank(F("search_vector"), query, cover_density=True)
    if not in_text:
        queryset = queryset.filter(metadata_match=True)
        return queryset.alias(rank=metadata_rank) if relevance else queryset

    ctx = access.get_access_context(request)
    # فهرست اصلی از قبل حذف و دیده‌شدن را بررسی کرده است.
    readable = Value(True) if ctx.is_staff else Exists(
        Resource.objects.filter(pk=OuterRef("pk")).filter(
            operation_q(ctx, (AccessGrant.Operation.READ,))
        )
    )
    current_texts = FileText.objects.filter(
        version__file__resource_id=OuterRef("pk"),
        version__is_current=True,
        version__extraction_status=FileVersion.ExtractionStatus.DONE,
        search_vector__isnull=False,
    ).exclude(normalized_text="")
    queryset = queryset.annotate(text_match=Case(
        When(readable, then=Exists(current_texts.filter(search_vector=query))),
        default=Value(False),
    )).filter(Q(metadata_match=True) | Q(text_match=True))
    if not relevance:
        return queryset

    metadata_vector = Coalesce(
        OuterRef("search_vector"), SearchVector(Value(""), config=SEARCH_CONFIG),
        output_field=SearchVectorField(),
    )
    combined_vector = Func(
        metadata_vector, F("search_vector"), template="(%(expressions)s)",
        arg_joiner=" || ", output_field=SearchVectorField(),
    )
    best_file_rank = (
        current_texts.annotate(combined_rank=SearchRank(combined_vector, query, cover_density=True))
        .order_by("-combined_rank", "pk").values("combined_rank")[:1]
    )
    # در منابع چندفایلی، بهترین امتیاز یک فایل جاری انتخاب می‌شود.
    return queryset.alias(rank=Case(
        When(readable, then=Coalesce(Subquery(best_file_rank), metadata_rank)),
        default=metadata_rank,
    ))


class ResourceListFilterBackend(BaseFilterBackend):
    """search، in_text، calendar، year_from، year_to، accessible و ordering برای فهرست منابع."""

    def filter_queryset(self, request, queryset, view):
        if getattr(view, "action", None) != "list":
            return queryset
        params = request.query_params
        errors = {}

        query = None
        raw_search = (params.get("search") or "").strip()
        if raw_search:
            query = build_search_query(raw_search, errors)

        in_text = _bool_param(params, "in_text", errors)
        accessible = _bool_param(params, "accessible", errors)

        calendar = (params.get("calendar") or "").strip()
        if calendar and calendar not in Resource.Calendar.values:
            errors["calendar"] = ["تقویم باید shamsi یا gregorian باشد."]
            calendar = ""
        year_from = _year_param(params, "year_from", errors)
        year_to = _year_param(params, "year_to", errors)
        wants_year = bool((params.get("year_from") or "").strip() or (params.get("year_to") or "").strip())
        if wants_year and not calendar and "calendar" not in errors:
            errors["calendar"] = ["برای فیلتر سال، نوع تقویم (calendar) الزامی است."]
        if year_from is not None and year_to is not None and year_from > year_to:
            errors["year_to"] = ["سال پایان نباید قبل از سال شروع باشد."]

        ordering = (params.get("ordering") or "").strip()
        if ordering:
            if ordering not in ALLOWED_ORDERINGS:
                errors["ordering"] = ["مقدار ordering نامعتبر است: " + "، ".join(ALLOWED_ORDERINGS)]
            elif ordering == "relevance" and not raw_search:
                errors["ordering"] = ["ordering=relevance فقط همراه search ممکن است."]
            elif ordering in YEAR_ORDERINGS and not calendar:
                errors["ordering"] = ["مرتب‌سازی بر اساس سال فقط همراه calendar ممکن است."]
        if errors:
            raise ValidationError(errors)

        if calendar:
            queryset = queryset.filter(calendar=calendar)  # بدون هیچ تبدیلی بین شمسی و میلادی
        if year_from is not None:
            queryset = queryset.filter(publication_year__gte=year_from)
        if year_to is not None:
            queryset = queryset.filter(publication_year__lte=year_to)
        if accessible:
            ctx = access.get_access_context(request)
            queryset = queryset.filter(operation_q(ctx, (
                AccessGrant.Operation.READ, AccessGrant.Operation.DOWNLOAD,
            ))).distinct()

        if not ordering:
            ordering = "relevance" if query is not None else "-created_at"
        if query is not None:
            queryset = _apply_search(
                queryset, query, in_text=in_text, relevance=ordering == "relevance", request=request,
            )
        if ordering == "relevance":
            return queryset.order_by("-rank", "-created_at", "id")
        if ordering in ORDERINGS:
            return queryset.order_by(*ORDERINGS[ordering])
        year = F("publication_year")
        expression = year.desc(nulls_last=True) if ordering.startswith("-") else year.asc(nulls_last=True)
        return queryset.order_by(expression, "id")


class _ResourceListThrottleBase(SimpleRateThrottle):
    setting_name = ""

    def get_rate(self):
        return getattr(settings, self.setting_name)

    def applies(self, request):
        raise NotImplementedError

    def allow_request(self, request, view):
        if getattr(view, "action", None) != "list" or not self.applies(request):
            return True
        return super().allow_request(request, view)

    def get_cache_key(self, request, view):
        user = request.user
        ident = user.pk if user and user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class ResourceListThrottle(_ResourceListThrottleBase):
    scope = "resource_list"
    setting_name = "RESOURCE_LIST_THROTTLE_RATE"

    def applies(self, request):
        return request.query_params.get("in_text") != "true"


class ResourceTextSearchThrottle(_ResourceListThrottleBase):
    scope = "resource_text_search"
    setting_name = "RESOURCE_TEXT_SEARCH_THROTTLE_RATE"

    def applies(self, request):
        return request.query_params.get("in_text") == "true"
