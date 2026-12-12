from django.db import transaction
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsAdmin

from .audit import log_action
from .models import Plan
from .serializers import PlanSerializer, PlanWriteSerializer
from .views import ResourcePagination


class PlanViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    """طرح‌ها: فقط مدیر. GET فهرست، POST ساخت، PATCH ویرایش (بخش ۱ قرارداد ۲.۰)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        # Plan فیلد created_at ندارد، پس ترتیب پایدار با id انجام می‌شود.
        queryset = Plan.objects.prefetch_related(
            "covered_categories", "covered_resources"
        ).order_by("-id")
        raw = self.request.query_params.get("is_active")
        if raw is not None:
            if raw not in ("true", "false"):
                raise ValidationError({"is_active": ["مقدار is_active باید true یا false باشد."]})
            queryset = queryset.filter(is_active=raw == "true")
        return queryset

    def get_serializer_class(self):
        if self.action in {"create", "update", "partial_update"}:
            return PlanWriteSerializer
        return PlanSerializer

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        plan = serializer.save()
        log_action(request.user, "plan.create", "plan", plan.pk)
        return Response(PlanSerializer(plan).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        plan = get_object_or_404(Plan.objects.select_for_update(), pk=self.kwargs["pk"])
        serializer = self.get_serializer(plan, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        plan = serializer.save()
        if request.data:
            log_action(
                request.user,
                "plan.update",
                "plan",
                plan.pk,
                note="فیلدهای ارسالی: " + "، ".join(sorted(request.data)),
            )
        return Response(PlanSerializer(plan).data)
