from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from library.audit import log_action
from library.models import LibrarianScope
from library.views import ResourcePagination

from .admin_serializers import (
    UserAdminSerializer,
    UserCreateSerializer,
    UserUpdateSerializer,
)
from .permissions import IsAdmin

User = get_user_model()


class LastAdmin(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "last_admin"
    default_detail = "آخرین مدیر فعال را نمی‌شود تنزل داد یا غیرفعال کرد."


def active_admin_count(exclude_pk=None):
    """تعداد مدیران فعال (نقش admin یا superuser)، با امکان کنار گذاشتن یک کاربر."""
    queryset = User.objects.filter(is_active=True).filter(
        Q(role="admin") | Q(is_superuser=True)
    )
    if exclude_pk is not None:
        queryset = queryset.exclude(pk=exclude_pk)
    return queryset.count()


def revoke_all_refresh_tokens(user):
    """همه‌ی refreshهای کاربر باطل می‌شوند؛ باید دوباره وارد شود."""
    for token in OutstandingToken.objects.filter(user=user):
        BlacklistedToken.objects.get_or_create(token=token)


class UserAdminViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """کاربران و نقش‌ها: فقط مدیر (بخش ۳ قرارداد ۲.۰)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    serializer_class = UserAdminSerializer
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        queryset = User.objects.all().order_by("-date_joined", "-id")
        params = self.request.query_params

        search = (params.get("search") or "").strip()
        if search:
            queryset = queryset.filter(
                Q(username__icontains=search) | Q(email__icontains=search)
            )

        role = params.get("role")
        if role:
            if role not in ("admin", "librarian", "user"):
                raise ValidationError({"role": ["نقش باید admin، librarian یا user باشد."]})
            if role == "admin":
                queryset = queryset.filter(Q(role="admin") | Q(is_superuser=True))
            else:
                queryset = queryset.filter(role=role, is_superuser=False)

        raw_active = params.get("is_active")
        if raw_active is not None:
            if raw_active not in ("true", "false"):
                raise ValidationError({"is_active": ["مقدار is_active باید true یا false باشد."]})
            queryset = queryset.filter(is_active=raw_active == "true")
        return queryset

    # ---------- ساخت ----------

    def create(self, request, *args, **kwargs):
        serializer = UserCreateSerializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            keys = sorted(exc.detail.keys()) if isinstance(exc.detail, dict) else []
            # فقط نام فیلدها ثبت می‌شود، نه مقدار ورودی (مخصوصاً رمز)
            log_action(
                request.user, "user.create", "user", "", success=False,
                note="فیلدهای نامعتبر: " + "، ".join(keys),
            )
            raise

        with transaction.atomic():
            user = serializer.save()
            log_action(request.user, "user.create", "user", user.pk, note=f"نقش: {user.role}")
        return Response(UserAdminSerializer(user).data, status=status.HTTP_201_CREATED)

    # ---------- ویرایش نقش یا وضعیت ----------

    @staticmethod
    def _log_failure(request, pk, raw, exc):
        wants_role = "role" in raw
        wants_active = "is_active" in raw
        if not (wants_role or wants_active):
            return
        if wants_role:
            action_name = "user.change_role"
        elif str(raw.get("is_active")).lower() == "false":
            action_name = "user.deactivate"
        else:
            action_name = "user.activate"
        if isinstance(exc, LastAdmin):
            note = "رد شد: آخرین مدیر فعال"
        else:
            keys = sorted(exc.detail.keys()) if isinstance(getattr(exc, "detail", None), dict) else []
            note = "رد شد: " + "، ".join(keys)
        log_action(request.user, action_name, "user", pk, success=False, note=note)

    @staticmethod
    def _check_rules(request, target, data):
        if target.pk == request.user.pk:
            raise ValidationError(
                {"non_field_errors": ["مدیر نمی‌تواند نقش یا وضعیت حساب خودش را تغییر دهد."]}
            )
        if target.is_superuser:
            raise ValidationError(
                {"non_field_errors": ["حساب مدیر ارشد از این مسیر قابل تغییر نیست."]}
            )
        leaving_admin = target.effective_role == "admin" and (
            ("role" in data and data["role"] != "admin") or data.get("is_active") is False
        )
        if leaving_admin and active_admin_count(exclude_pk=target.pk) == 0:
            raise LastAdmin()

    @staticmethod
    def _apply(request, target, data):
        revoke_tokens = False

        new_role = data.get("role")
        if new_role is not None and new_role != target.role:
            old_role = target.role
            target.role = new_role
            target.save(update_fields=["role"])
            if new_role != "librarian":
                LibrarianScope.objects.filter(user=target).delete()
            log_action(
                request.user, "user.change_role", "user", target.pk,
                note=f"{old_role} → {new_role}",
            )
            revoke_tokens = True

        if "is_active" in data and data["is_active"] != target.is_active:
            target.is_active = data["is_active"]
            target.save(update_fields=["is_active"])
            log_action(
                request.user,
                "user.activate" if target.is_active else "user.deactivate",
                "user", target.pk,
            )
            if not target.is_active:
                revoke_tokens = True

        if revoke_tokens:
            revoke_all_refresh_tokens(target)

    def partial_update(self, request, *args, **kwargs):
        pk = self.kwargs["pk"]
        serializer = UserUpdateSerializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            self._log_failure(request, pk, request.data, exc)
            raise
        data = serializer.validated_data

        try:
            with transaction.atomic():
                target = get_object_or_404(User.objects.select_for_update(), pk=pk)
                self._check_rules(request, target, data)
                self._apply(request, target, data)
        except (ValidationError, LastAdmin) as exc:
            # ثبت شکست بیرون از تراکنش انجام می‌شود
            self._log_failure(request, pk, data, exc)
            raise

        return Response(UserAdminSerializer(target).data)
