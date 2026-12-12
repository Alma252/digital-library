import uuid

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import transaction
from django.db.models import Case, CharField, Value, When
from django.http import Http404
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import MethodNotAllowed, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsAdmin

from .audit import log_action
from .grant_serializers import GrantCreateSerializer, GrantSerializer
from .models import AccessGrant
from .subscription_views import AlreadyExists
from .views import ResourcePagination

User = get_user_model()
GRANT_STATES = ("active", "scheduled", "expired", "revoked")


@api_view(["put", "patch", "delete"])
def grant_detail_not_allowed(request, pk):
    """ویرایش و حذف مجوز نداریم؛ مسیر باید ۴۰۵ بدهد، نه ۴۰۴."""
    raise MethodNotAllowed(request.method)


class GrantViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """مجوز اختصاصی: فقط مدیر (بخش ۲ قرارداد ۲.۰)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    serializer_class = GrantSerializer
    http_method_names = ["get", "post", "head", "options"]

    @staticmethod
    def _base_queryset():
        return AccessGrant.objects.select_related(
            "user", "group", "resource", "category", "granted_by"
        )

    def _int_param(self, name, label):
        raw = self.request.query_params.get(name)
        if not raw:
            return None
        if not raw.isdigit():
            raise ValidationError({name: [f"شناسه {label} باید عدد صحیح باشد."]})
        return int(raw)

    def get_queryset(self):
        now = timezone.now()
        queryset = (
            self._base_queryset()
            .annotate(
                current_state=Case(
                    When(revoked_at__isnull=False, then=Value("revoked")),
                    When(valid_until__lte=now, then=Value("expired")),
                    When(valid_from__gt=now, then=Value("scheduled")),
                    default=Value("active"),
                    output_field=CharField(),
                )
            )
            .order_by("-created_at", "-id")
        )

        user_id = self._int_param("user", "کاربر")
        if user_id is not None:
            queryset = queryset.filter(user_id=user_id)
        group_id = self._int_param("group", "گروه")
        if group_id is not None:
            queryset = queryset.filter(group_id=group_id)
        category_id = self._int_param("category", "دسته")
        if category_id is not None:
            queryset = queryset.filter(category_id=category_id)

        raw_resource = self.request.query_params.get("resource")
        if raw_resource:
            try:
                resource_id = uuid.UUID(raw_resource)
            except ValueError:
                raise ValidationError({"resource": ["شناسه منبع نامعتبر است."]})
            queryset = queryset.filter(resource_id=resource_id)

        raw_operation = self.request.query_params.get("operation")
        if raw_operation:
            if raw_operation not in AccessGrant.Operation.values:
                raise ValidationError(
                    {"operation": ["عملیات باید view_info، preview، read یا download باشد."]}
                )
            queryset = queryset.filter(operation=raw_operation)

        raw_state = self.request.query_params.get("state")
        if raw_state:
            if raw_state not in GRANT_STATES:
                raise ValidationError(
                    {"state": ["وضعیت باید active، scheduled، expired یا revoked باشد."]}
                )
            queryset = queryset.filter(current_state=raw_state)
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = GrantCreateSerializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            keys = sorted(exc.detail.keys()) if isinstance(exc.detail, dict) else []
            # فقط نام فیلدها ثبت می‌شود، نه مقدار ورودی.
            log_action(
                request.user, "grant.create", "grant", "", success=False,
                note="فیلدهای نامعتبر: " + "، ".join(keys),
            )
            raise

        data = serializer.validated_data
        try:
            grant = self._create_grant(data, request.user)
        except AlreadyExists as exc:
            log_action(
                request.user, "grant.create", "grant", exc.extra.get("grant_id", ""),
                success=False, note="مجوز یکسان از قبل وجود دارد",
            )
            raise

        log_action(request.user, "grant.create", "grant", grant.pk, note=data["operation"])
        grant = self._base_queryset().get(pk=grant.pk)
        return Response(GrantSerializer(grant).data, status=status.HTTP_201_CREATED)

    @staticmethod
    def _create_grant(data, actor):
        user = data.get("user")
        group = data.get("group")
        resource = data.get("resource")
        category = data.get("category")
        with transaction.atomic():
            # دو ساخت هم‌زمان برای یک گیرنده پشت سر هم اجرا می‌شوند.
            if user is not None:
                User.objects.select_for_update().get(pk=user.pk)
            else:
                Group.objects.select_for_update().get(pk=group.pk)

            duplicate = AccessGrant.objects.filter(
                user=user, group=group, resource=resource, category=category,
                operation=data["operation"], revoked_at__isnull=True,
            ).first()
            if duplicate is not None:
                raise AlreadyExists(
                    "مجوز یکسان لغونشده از قبل وجود دارد؛ ابتدا آن را لغو کنید.",
                    grant_id=str(duplicate.pk),
                )
            return AccessGrant.objects.create(
                user=user, group=group, resource=resource, category=category,
                operation=data["operation"],
                valid_from=data.get("valid_from"), valid_until=data.get("valid_until"),
                granted_by=actor,
            )

    @action(detail=True, methods=["post"])
    def revoke(self, request, pk=None):
        # شناسه‌ی غیرعددی هم ۴۰۴ می‌گیرد، نه خطای ۵۰۰.
        try:
            grant_pk = int(pk)
        except (TypeError, ValueError):
            raise Http404
        with transaction.atomic():
            # ستون‌های FK قابل‌null هستند؛ قفل فقط روی خود رکورد.
            grant = get_object_or_404(
                AccessGrant.objects.select_for_update(of=("self",)), pk=grant_pk
            )
            changed = grant.revoked_at is None
            if changed:
                grant.revoked_at = timezone.now()
                grant.save(update_fields=["revoked_at"])
        log_action(
            request.user, "grant.revoke", "grant", grant.pk,
            note="" if changed else "قبلاً لغو شده بود؛ بدون تغییر",
        )
        grant = self._base_queryset().get(pk=grant.pk)
        return Response(GrantSerializer(grant).data)
