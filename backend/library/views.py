from django.db import transaction
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.generics import get_object_or_404
from rest_framework.pagination import PageNumberPagination
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from . import access
from urllib.parse import urlsplit

from rest_framework.response import Response
from users.permissions import IsAdmin, IsLibrarianOrAdmin
from .audit import log_action
from .models import Resource
from .resource_similarity import EditConflict, ResourceEditVersion, SimilarityParams, resource_warnings, similar_resources
from .serializers import ResourceListSerializer, ResourceDetailSerializer, ResourceWriteSerializer
from .usage import record_page_view
from .search import ResourceListFilterBackend, ResourceListThrottle, ResourceTextSearchThrottle
from .search_serializers import ResourceSearchListSerializer


def _relative_url(url):
    if not url:
        return None

    parts = urlsplit(url)
    if parts.query:
        return f"{parts.path}?{parts.query}"

    return parts.path


class ResourcePagination(PageNumberPagination):
    page_size = 10
    page_size_query_param = "page_size"
    max_page_size = 50

    def get_paginated_response(self, data):
        paginator = self.page.paginator

        return Response(
            {
                "count": paginator.count,
                "page": self.page.number,
                "page_size": paginator.per_page,
                "total_pages": paginator.num_pages,
                "next": _relative_url(self.get_next_link()),
                "previous": _relative_url(self.get_previous_link()),
                "results": data,
            }
        )


class ResourceViewSet(mixins.ListModelMixin,mixins.RetrieveModelMixin,viewsets.GenericViewSet,):
    serializer_class = ResourceListSerializer
    pagination_class = ResourcePagination
    filter_backends = [ResourceListFilterBackend]
    throttle_classes = [ResourceListThrottle, ResourceTextSearchThrottle]

    def get_queryset(self):
        queryset = Resource.objects.filter(is_deleted=False)
        ctx = access.get_access_context(self.request)
        queryset = queryset.filter(access.listing_q(ctx)).distinct()
        queryset = queryset.prefetch_related("categories", "authors", "tags")

        queryset = queryset.order_by("-created_at", "id")

        category_values = self.request.query_params.getlist("category")
        if category_values:
            try:
                category_ids = [int(value) for value in category_values]
            except ValueError:
                raise ValidationError(
                        {"category": ["شناسهٔ هر دسته باید عدد صحیح باشد."]}
                )

            queryset = queryset.filter(categories__id__in=category_ids).distinct()
        tag_values = self.request.query_params.getlist("tag")
        if tag_values:
            try:
                tag_ids = [int(value) for value in tag_values]
            except ValueError:
                raise ValidationError({"tag": ["شناسهٔ هر برچسب باید عدد صحیح باشد."]})
            queryset = queryset.filter(tags__id__in=tag_ids).distinct()
        language = self.request.query_params.get("language")
        if language:
            queryset = queryset.filter(language=language)

        file_type = self.request.query_params.get("file_type")
        if file_type:
            queryset = queryset.filter(
                files__versions__is_current=True,
                files__versions__file__file_type=file_type,
                ).distinct()
        return queryset

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        # فقط GET موفق؛ HEAD، خطاها (۴۰۱ و ۴۰۳ و ۴۰۴) و فهرست‌ها رویداد نمی‌سازند
        if request.method == "GET" and response.status_code == 200:
            record_page_view(self.kwargs.get("pk"), request.user)
        return response


    def get_permissions(self):
        if self.action == "destroy":
            return [IsAuthenticated(), IsAdmin()]
        if self.action in {"create", "partial_update", "publish", "archive", "similar"}:
            return [IsAuthenticated(), IsLibrarianOrAdmin()]
        return super().get_permissions()

    def get_serializer_class(self):
        if self.action in {"create", "partial_update"}:
            return ResourceWriteSerializer
        if self.action == "retrieve":
            return ResourceDetailSerializer
        if self.action == "list" and (self.request.query_params.get("search") or "").strip():
            return ResourceSearchListSerializer
        return ResourceListSerializer

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        resource = serializer.save(created_by=request.user)

        response_serializer = ResourceDetailSerializer(
            resource, context=self.get_serializer_context()
        )
        ctx = access.get_access_context(request)
        return Response(
            {**response_serializer.data, "warnings": resource_warnings(resource, ctx)},
            status=status.HTTP_201_CREATED,
        )

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        resource = self._get_locked_resource()
        version = ResourceEditVersion(data=request.data)
        version.is_valid(raise_exception=True)
        if version.validated_data["updated_at"] != resource.updated_at:
            raise EditConflict(resource.updated_at)
        old_policy = resource.access_policy
        serializer = self.get_serializer(
            resource, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        resource = serializer.save()
        if resource.access_policy != old_policy:
            log_action(
                request.user,
                "resource.update_policy",
                "resource",
                resource.id,
                note=f"{old_policy or '-'} → {resource.access_policy or '-'}",
            )

        response_serializer = ResourceDetailSerializer(
            resource, context=self.get_serializer_context()
        )
        ctx = access.get_access_context(request)
        return Response({**response_serializer.data, "warnings": resource_warnings(resource, ctx)})

    @action(detail=False, methods=["get"])
    def similar(self, request):
        params = SimilarityParams(data=request.query_params)
        params.is_valid(raise_exception=True)
        ctx = access.get_access_context(request)
        return Response(similar_resources(ctx=ctx, **params.validated_data))

    def _get_locked_resource(self):
        resource = get_object_or_404(
            Resource.objects.select_for_update(),
            pk=self.kwargs["pk"],
            is_deleted=False,
        )
        self.check_object_permissions(self.request, resource)
        access.require_manageable(self.request, resource)
        return resource

    @action(detail=True, methods=["post"])
    def publish(self, request, pk=None):
        try:
            with transaction.atomic():
                resource = self._get_locked_resource()
                if resource.status == Resource.Status.PUBLISHED:
                    return self._lifecycle_response(resource)

                errors = {}
                if not resource.title.strip():
                    errors["title"] = ["عنوان منبع الزامی است."]
                if not resource.files.filter(versions__is_current=True).exists():
                    errors["file"] = ["برای انتشار، یک فایل جاری لازم است."]
                if resource.access_policy not in Resource.AccessPolicy.values:
                    errors["access_policy"] = ["سیاست دسترسی معتبر الزامی است."]
                if errors:
                    raise ValidationError(errors)
                return self._change_status(resource, Resource.Status.PUBLISHED, "resource.publish")
        except ValidationError as exc:
            log_action(
                request.user, "resource.publish", "resource", pk, success=False,
                note="فیلدهای ناقص: " + "، ".join(exc.detail),
            )
            raise

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        message = "فقط منبع منتشرشده را می‌شود بایگانی کرد."
        try:
            with transaction.atomic():
                resource = self._get_locked_resource()
                if resource.status != Resource.Status.PUBLISHED:
                    raise ValidationError({"non_field_errors": [message]})
                return self._change_status(resource, Resource.Status.ARCHIVED, "resource.archive")
        except ValidationError:
            log_action(
                request.user, "resource.archive", "resource", pk, success=False, note=message,
            )
            raise

    def _change_status(self, resource, new_status, log_name):
        resource.status = new_status
        resource.save(update_fields=["status", "updated_at"])
        log_action(self.request.user, log_name, "resource", resource.pk)
        return self._lifecycle_response(resource)

    def _lifecycle_response(self, resource):
        serializer = ResourceDetailSerializer(resource, context=self.get_serializer_context())
        return Response(serializer.data)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        resource = self._get_locked_resource()
        resource.is_deleted = True
        resource.deleted_at = timezone.now()
        resource.save(update_fields=["is_deleted", "deleted_at", "updated_at"])
        log_action(request.user, "resource.delete", "resource", resource.pk)
        return Response(status=status.HTTP_204_NO_CONTENT)
