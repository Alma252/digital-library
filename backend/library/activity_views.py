import re
from datetime import date, datetime, time, timedelta, timezone as dt_timezone

from django.utils.dateparse import parse_datetime
from rest_framework import mixins, serializers, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated

from users.permissions import IsAdmin

from .models import ActivityLog
from .views import ResourcePagination

DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
ACTION_RE = re.compile(r"[a-z][a-z0-9_.]{0,99}")
BAD_TIME = "مقدار باید تاریخ (مثل 2026-12-09) یا زمان ISO (مثل 2026-12-09T10:30:00Z) باشد."
BAD_ACTOR = "شناسه عامل باید عدد صحیح باشد."
BIGINT_MAX = 9223372036854775807


def _parse_actor(raw):
    """شناسه‌ی عامل: هر عددی در دامنه‌ی bigint، هم‌اندازه‌ی ستون id مدل User."""
    if not (raw.isascii() and raw.isdigit() and len(raw) <= 19):
        raise ValidationError({"actor": [BAD_ACTOR]})
    value = int(raw)
    if value > BIGINT_MAX:
        raise ValidationError({"actor": [BAD_ACTOR]})
    return value


def _parse_bound(raw, key, is_end):
    """برمی‌گرداند (مقدار، exclusive). تاریخ و زمان بدون منطقه‌ی زمانی UTC حساب می‌شوند.

    تاریخ بدون ساعت برای `to` یعنی تا پایان همان روز (مرز بالا، شروع روز بعد، exclusive).
    """
    value = None
    try:
        if DATE_RE.fullmatch(raw):
            day = date.fromisoformat(raw)
            start = datetime.combine(day, time.min, tzinfo=dt_timezone.utc)
            return (start + timedelta(days=1), True) if is_end else (start, False)
        value = parse_datetime(raw)
    except (ValueError, OverflowError):
        value = None
    if value is None:
        raise ValidationError({key: [BAD_TIME]})
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt_timezone.utc)
    return value, False


class ActivityLogSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()

    class Meta:
        model = ActivityLog
        fields = [
            "id", "created_at", "actor", "action",
            "target_type", "target_id", "result", "note",
        ]

    def get_actor(self, log):
        if log.actor_id is None:
            return None
        return {"id": log.actor_id, "username": log.actor.username}


class ActivityLogViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """سابقه عملیات: فقط مدیر، فقط خواندنی (بخش ۴ قرارداد ۲.۰)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    serializer_class = ActivityLogSerializer
    http_method_names = ["get", "head", "options"]

    def get_queryset(self):
        queryset = ActivityLog.objects.select_related("actor").order_by("-created_at", "-id")
        params = self.request.query_params

        actor = (params.get("actor") or "").strip()
        if actor:
            queryset = queryset.filter(actor_id=_parse_actor(actor))

        action = (params.get("action") or "").strip()
        if action:
            if not ACTION_RE.fullmatch(action):
                raise ValidationError({
                    "action": ["نام عملیات نامعتبر است؛ مثلاً resource.publish یا پیشوند resource. ."]
                })
            if action.endswith("."):
                queryset = queryset.filter(action__startswith=action)
            else:
                queryset = queryset.filter(action=action)

        result = (params.get("result") or "").strip()
        if result:
            if result not in ActivityLog.Result.values:
                raise ValidationError({"result": ["نتیجه باید success یا failure باشد."]})
            queryset = queryset.filter(result=result)

        target_type = (params.get("target_type") or "").strip()
        if target_type:
            if len(target_type) > 50:
                raise ValidationError({"target_type": ["نوع هدف حداکثر ۵۰ نویسه است."]})
            queryset = queryset.filter(target_type=target_type)

        target_id = (params.get("target_id") or "").strip()
        if target_id:
            if len(target_id) > 64:
                raise ValidationError({"target_id": ["شناسه هدف حداکثر ۶۴ نویسه است."]})
            queryset = queryset.filter(target_id=target_id)

        lower = upper = None
        upper_exclusive = False
        raw_from = (params.get("from") or "").strip()
        raw_to = (params.get("to") or "").strip()
        if raw_from:
            lower, _ = _parse_bound(raw_from, "from", False)
        if raw_to:
            upper, upper_exclusive = _parse_bound(raw_to, "to", True)
        if lower is not None and upper is not None:
            if lower > upper or (upper_exclusive and lower >= upper):
                raise ValidationError({"to": ["پایان بازه نباید قبل از شروع آن باشد."]})
        if lower is not None:
            queryset = queryset.filter(created_at__gte=lower)
        if upper is not None:
            if upper_exclusive:
                queryset = queryset.filter(created_at__lt=upper)
            else:
                queryset = queryset.filter(created_at__lte=upper)
        return queryset
