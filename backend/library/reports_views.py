from datetime import timedelta, timezone as dt_timezone

from django.contrib.auth import get_user_model
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsAdmin

from .activity_views import _parse_bound
from .models import Resource, Subscription, UsageEvent

User = get_user_model()
Kind = UsageEvent.Kind

DEFAULT_DAYS = 30
MAX_DAYS = 366
LIMIT_DEFAULT = 10
LIMIT_MAX = 50

DEFINITIONS = {
    "page_views": "تعداد دفعاتی که صفحه‌ی یک منبع با موفقیت بارگذاری شده است. این عدد به دریافت فایل ربطی ندارد.",
    "reads": "تعداد مطالعه‌های آنلاین موفق (فایل واقعاً تحویل داده شده است).",
    "downloads": "تعداد دانلودهای موفق؛ فقط وقتی فایل واقعاً تحویل داده شده. دیدن صفحه‌ی منبع دانلود حساب نمی‌شود.",
    "failed_reads": "درخواست‌هایی که مجوز داشتند ولی فایل خوانده نشد (مثلاً فایل روی سرور نبود).",
    "failed_downloads": "درخواست‌هایی که مجوز داشتند ولی فایل خوانده نشد (مثلاً فایل روی سرور نبود).",
    "active_users": "تعداد کاربران واردشده‌ای که در بازه دست‌کم یک مشاهده، مطالعه یا دانلود موفق داشته‌اند.",
}
METRICS = {
    "page_view": ("page_views", Kind.PAGE_VIEW),
    "read": ("reads", Kind.READ),
    "download": ("downloads", Kind.DOWNLOAD),
}


def _iso(value):
    return value.astimezone(dt_timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def resolve_range(params):
    """(lower، upper، upper_exclusive، نمایش). کلید خطا: to اگر آمده باشد، وگرنه from."""
    now = timezone.now()
    raw_from = (params.get("from") or "").strip()
    raw_to = (params.get("to") or "").strip()
    key = "to" if raw_to else "from"

    upper, exclusive = _parse_bound(raw_to, "to", True) if raw_to else (now, False)
    if raw_from:
        lower, _ = _parse_bound(raw_from, "from", False)
    else:
        lower = upper - timedelta(days=DEFAULT_DAYS)

    if lower > upper or (exclusive and lower >= upper):
        raise ValidationError({key: ["پایان بازه نباید قبل از شروع آن باشد."]})
    if upper - lower > timedelta(days=MAX_DAYS):
        raise ValidationError({key: [f"بازه نباید بیشتر از {MAX_DAYS} روز باشد."]})
    shown_upper = upper - timedelta(seconds=1) if exclusive else upper
    return lower, upper, exclusive, {"from": _iso(lower), "to": _iso(shown_upper)}


def _in_range(queryset, lower, upper, exclusive, field="created_at"):
    queryset = queryset.filter(**{f"{field}__gte": lower})
    upper_lookup = f"{field}__lt" if exclusive else f"{field}__lte"
    return queryset.filter(**{upper_lookup: upper})


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdmin])
def report_overview(request):
    """نمای کلی: منابع و کاربران وضعیت همین لحظه‌اند؛ فقط created_in_range و usage به بازه بسته‌اند."""
    lower, upper, exclusive, shown = resolve_range(request.query_params)
    now = timezone.now()

    live = Resource.objects.filter(is_deleted=False)
    by_status = {value: 0 for value in Resource.Status.values}
    for row in live.values("status").annotate(n=Count("id")):
        by_status[row["status"]] = row["n"]

    users = User.objects.all()
    by_role = {
        "admin": users.filter(Q(is_superuser=True) | Q(role="admin")).count(),
        "librarian": users.filter(role="librarian", is_superuser=False).count(),
        "user": users.filter(role="user", is_superuser=False).count(),
    }

    usage = _in_range(UsageEvent.objects.all(), lower, upper, exclusive).aggregate(
        page_views=Count("id", filter=Q(kind=Kind.PAGE_VIEW, success=True)),
        reads=Count("id", filter=Q(kind=Kind.READ, success=True)),
        downloads=Count("id", filter=Q(kind=Kind.DOWNLOAD, success=True)),
        failed_reads=Count("id", filter=Q(kind=Kind.READ, success=False)),
        failed_downloads=Count("id", filter=Q(kind=Kind.DOWNLOAD, success=False)),
        active_users=Count("user", filter=Q(success=True, user__isnull=False), distinct=True),
    )

    return Response({
        "range": shown,
        "resources": {
            "total": live.count(),
            "by_status": by_status,
            "created_in_range": _in_range(live, lower, upper, exclusive).count(),
        },
        "users": {
            "total": users.count(),
            "active": users.filter(is_active=True).count(),
            "by_role": by_role,
        },
        "subscriptions": {
            "active_now": Subscription.objects.filter(
                status=Subscription.Status.ACTIVE, start_date__lte=now, end_date__gt=now
            ).count(),
        },
        "usage": usage,
        "definitions": DEFINITIONS,
    })


def _limit(params):
    raw = (params.get("limit") or "").strip()
    if not raw:
        return LIMIT_DEFAULT
    if not raw.isascii() or not raw.isdigit() or int(raw) < 1:
        raise ValidationError({"limit": ["مقدار limit باید عدد صحیح مثبت باشد."]})
    return min(int(raw), LIMIT_MAX)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsAdmin])
def report_top_resources(request):
    """پرمراجعه‌ترین منابع بر اساس یک شاخص؛ فقط رویدادهای موفق و منابع حذف‌نشده."""
    params = request.query_params
    metric = (params.get("metric") or "").strip()
    if metric not in METRICS:
        raise ValidationError({"metric": ["metric الزامی است و باید page_view، read یا download باشد."]})
    limit = _limit(params)
    lower, upper, exclusive, shown = resolve_range(params)
    definition_key, kind = METRICS[metric]

    events = _in_range(
        UsageEvent.objects.filter(kind=kind, success=True, resource__is_deleted=False),
        lower, upper, exclusive,
    )
    rows = list(
        events.values("resource_id")
        .annotate(count=Count("id"))
        .order_by("-count", "resource_id")[:limit]
    )
    resources = Resource.objects.in_bulk([row["resource_id"] for row in rows])
    return Response({
        "metric": metric,
        "range": shown,
        "results": [
            {
                "id": str(row["resource_id"]),
                "title": resources[row["resource_id"]].title,
                "status": resources[row["resource_id"]].status,
                "count": row["count"],
            }
            for row in rows
        ],
        "definitions": {definition_key: DEFINITIONS[definition_key]},
    })
