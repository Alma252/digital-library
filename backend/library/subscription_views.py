from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models import Case, CharField, Q, Value, When
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsAdmin

from .audit import log_action
from .models import Subscription, SubscriptionOperation
from .serializers import (
    SubscriptionActivateSerializer,
    SubscriptionRenewSerializer,
    SubscriptionSerializer,
)
from .views import ResourcePagination

User = get_user_model()

CANCELLED_RENEW_MESSAGE = "اشتراک لغوشده را نمی‌شود تمدید کرد؛ اشتراک جدید فعال کنید."


class AlreadyExists(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "already_exists"
    default_detail = "رکورد یکسان از قبل وجود دارد."

    def __init__(self, detail=None, **extra):
        super().__init__(detail=detail)
        self.extra = extra


class SubscriptionViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """اشتراک‌ها: فقط مدیر. فهرست، فعال‌سازی، تمدید و لغو (بخش ۱ قرارداد ۲.۰)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    serializer_class = SubscriptionSerializer
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        # وضعیت مؤثر در همان کوئری حساب می‌شود؛ چیزی در دیتابیس نوشته نمی‌شود.
        now = timezone.now()
        queryset = (
            Subscription.objects.select_related("user", "plan")
            .annotate(
                current_status=Case(
                    When(
                        status=Subscription.Status.CANCELLED,
                        then=Value(Subscription.Status.CANCELLED),
                    ),
                    When(
                        Q(status=Subscription.Status.EXPIRED) | Q(end_date__lte=now),
                        then=Value(Subscription.Status.EXPIRED),
                    ),
                    default=Value(Subscription.Status.ACTIVE),
                    output_field=CharField(),
                )
            )
            .order_by("-created_at", "-id")
        )

        raw_user = self.request.query_params.get("user")
        if raw_user:
            if not raw_user.isdigit():
                raise ValidationError({"user": ["شناسه کاربر باید عدد صحیح باشد."]})
            queryset = queryset.filter(user_id=int(raw_user))

        raw_plan = self.request.query_params.get("plan")
        if raw_plan:
            if not raw_plan.isdigit():
                raise ValidationError({"plan": ["شناسه طرح باید عدد صحیح باشد."]})
            queryset = queryset.filter(plan_id=int(raw_plan))

        raw_status = self.request.query_params.get("status")
        if raw_status:
            if raw_status not in Subscription.Status.values:
                raise ValidationError(
                    {"status": ["وضعیت باید active، expired یا cancelled باشد."]}
                )
            queryset = queryset.filter(current_status=raw_status)
        return queryset

    def create(self, request, *args, **kwargs):
        """فعال‌سازی دستی اشتراک."""
        serializer = SubscriptionActivateSerializer(data=request.data)
        if not serializer.is_valid():
            # فقط نام کلیدهای خطا ثبت می‌شود؛ هیچ مقدار ورودی در سابقه نمی‌رود.
            log_action(
                request.user,
                "subscription.activate",
                "subscription",
                "",
                success=False,
                note="فیلدهای نامعتبر: " + ", ".join(serializer.errors.keys()),
            )
            raise ValidationError(serializer.errors)
        user = serializer.validated_data["user"]
        plan = serializer.validated_data["plan"]
        request_id = serializer.validated_data["request_id"]

        try:
            subscription, created = self._activate(user, plan, request_id, request.user)
        except AlreadyExists as exc:
            log_action(
                request.user,
                "subscription.activate",
                "subscription",
                exc.extra.get("subscription_id", ""),
                success=False,
                note="فعال‌سازی رد شد: " + str(exc.detail),
            )
            raise
        log_action(request.user, "subscription.activate", "subscription", subscription.pk)
        return Response(
            SubscriptionSerializer(subscription).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    def _activate(self, user, plan, request_id, actor):
        now = timezone.now()
        try:
            with transaction.atomic():
                operation = self._operation(request_id)
                if operation is not None:
                    subscription = operation.subscription
                    same_request = (
                        operation.kind == SubscriptionOperation.Kind.ACTIVATE
                        and subscription.user_id == user.pk
                        and subscription.plan_id == plan.pk
                    )
                    if same_request:
                        return subscription, False
                    raise AlreadyExists(request_id=str(request_id))

                # دو فعال‌سازی هم‌زمان برای یک کاربر پشت سر هم اجرا می‌شوند.
                User.objects.select_for_update().get(pk=user.pk)
                active = (
                    Subscription.objects.select_for_update()
                    .filter(user=user, plan=plan, status=Subscription.Status.ACTIVE)
                    .first()
                )
                if active is not None:
                    raise AlreadyExists(subscription_id=str(active.pk))

                subscription = Subscription.objects.create(
                    user=user,
                    plan=plan,
                    status=Subscription.Status.ACTIVE,
                    start_date=now,
                    end_date=now + timedelta(days=plan.duration_days),
                    created_by=actor,
                )
                SubscriptionOperation.objects.create(
                    subscription=subscription,
                    kind=SubscriptionOperation.Kind.ACTIVATE,
                    request_id=request_id,
                    performed_by=actor,
                    new_end_date=subscription.end_date,
                )
                return subscription, True
        except IntegrityError:
            # درخواست رقیب زودتر ثبت شد؛ همان نتیجه‌ی قبلی برگردانده می‌شود.
            operation = self._operation(request_id)
            if operation is not None:
                subscription = operation.subscription
                if (
                    operation.kind == SubscriptionOperation.Kind.ACTIVATE
                    and subscription.user_id == user.pk
                    and subscription.plan_id == plan.pk
                ):
                    return subscription, False
                raise AlreadyExists(request_id=str(request_id))
            active = Subscription.objects.filter(
                user=user, plan=plan, status=Subscription.Status.ACTIVE
            ).first()
            if active is not None:
                raise AlreadyExists(subscription_id=str(active.pk))
            raise

    @staticmethod
    def _operation(request_id):
        return (
            SubscriptionOperation.objects.select_related("subscription")
            .filter(request_id=request_id)
            .first()
        )

    @action(detail=True, methods=["post"])
    def renew(self, request, pk=None):
        serializer = SubscriptionRenewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        request_id = serializer.validated_data["request_id"]

        try:
            subscription, extended = self._renew(pk, request_id, request.user)
        except ValidationError:
            log_action(
                request.user,
                "subscription.renew",
                "subscription",
                pk,
                success=False,
                note=CANCELLED_RENEW_MESSAGE,
            )
            raise
        except AlreadyExists as exc:
            log_action(
                request.user,
                "subscription.renew",
                "subscription",
                pk,
                success=False,
                note="تمدید رد شد: " + str(exc.detail),
            )
            raise
        log_action(
            request.user,
            "subscription.renew",
            "subscription",
            subscription.pk,
            note="" if extended else "درخواست تکراری؛ بدون تغییر",
        )
        return Response(SubscriptionSerializer(subscription).data)

    def _renew(self, pk, request_id, actor):
        now = timezone.now()
        try:
            with transaction.atomic():
                subscription = get_object_or_404(
                    Subscription.objects.select_for_update().select_related("plan"), pk=pk
                )
                operation = self._operation(request_id)
                if operation is not None:
                    if (
                        operation.kind == SubscriptionOperation.Kind.RENEW
                        and operation.subscription_id == subscription.pk
                    ):
                        return subscription, False
                    raise AlreadyExists(request_id=str(request_id))

                if subscription.status == Subscription.Status.CANCELLED:
                    raise ValidationError(
                        {"non_field_errors": [CANCELLED_RENEW_MESSAGE]}
                    )

                duration = timedelta(days=subscription.plan.duration_days)
                previous_end = subscription.end_date
                if (
                    subscription.status == Subscription.Status.ACTIVE
                    and previous_end > now
                ):
                    # فعال: از تاریخ پایان فعلی ادامه پیدا می‌کند.
                    subscription.end_date = previous_end + duration
                else:
                    # منقضی: از الان دوباره شروع می‌شود.
                    subscription.start_date = now
                    subscription.end_date = now + duration
                    subscription.status = Subscription.Status.ACTIVE
                subscription.save(update_fields=["start_date", "end_date", "status"])

                SubscriptionOperation.objects.create(
                    subscription=subscription,
                    kind=SubscriptionOperation.Kind.RENEW,
                    request_id=request_id,
                    performed_by=actor,
                    previous_end_date=previous_end,
                    new_end_date=subscription.end_date,
                )
                return subscription, True
        except IntegrityError:
            operation = self._operation(request_id)
            if operation is not None and operation.subscription_id == int(pk):
                return operation.subscription, False
            raise

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        with transaction.atomic():
            subscription = get_object_or_404(
                Subscription.objects.select_for_update().select_related("user", "plan"),
                pk=pk,
            )
            changed = subscription.status != Subscription.Status.CANCELLED
            if changed:
                subscription.status = Subscription.Status.CANCELLED
                subscription.save(update_fields=["status"])

        log_action(
            request.user,
            "subscription.cancel",
            "subscription",
            subscription.pk,
            note="" if changed else "قبلاً لغو شده بود؛ بدون تغییر",
        )
        return Response(SubscriptionSerializer(subscription).data)
