from pathlib import Path
from urllib.parse import urlsplit

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from . import access
from .file_storage import store_uploaded_file
from .models import FileVersion, Resource, ResourceFile
from .serializers import ResourceDetailSerializer, ResourceListSerializer


class DuplicateFile(APIException):
    status_code = 409
    default_detail = "This file has already been uploaded for this resource."
    default_code = "duplicate_file"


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


class ResourceViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = ResourceListSerializer
    pagination_class = ResourcePagination
    filter_backends = [filters.SearchFilter]
    search_fields = ["title", "authors__name"]

    def get_queryset(self):
        queryset = Resource.objects.filter(is_deleted=False)
        user = self.request.user

        role = access.role_of(user)

        if role not in access.ADMIN_ROLES:
            queryset = queryset.filter(status=Resource.Status.PUBLISHED)

        policies = access.visible_policies(user)
        if policies is not None:
            queryset = queryset.filter(access_policy__in=policies)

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

    def get_serializer_class(self):
        if self.action == "retrieve":
            return ResourceDetailSerializer
        return ResourceListSerializer


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def upload_resource_file(request, resource_id):
    role = getattr(request.user, "effective_role", None)
    if callable(role):
        role = role()

    if role is None:
        role = getattr(request.user, "role", None)

    role = getattr(role, "value", role)

    if not (request.user.is_superuser or role in {"admin", "librarian"}):
        raise PermissionDenied()

    resource = get_object_or_404(Resource, pk=resource_id)
    uploaded_file = request.FILES.get("file")

    if uploaded_file is None:
        raise ValidationError({"file": "ارسال فایل الزامی است."})

    stored = store_uploaded_file(uploaded_file)
    saved_path = Path(settings.PRIVATE_FILE_STORAGE_ROOT) / stored["stored_path"]

    try:
        with transaction.atomic():
            duplicate_exists = FileVersion.objects.filter(
                file__resource=resource,
                sha256=stored["sha256"],
            ).exists()

            if duplicate_exists:
                raise DuplicateFile()

            resource_file, _ = ResourceFile.objects.get_or_create(
                resource=resource,
                file_type=stored["file_type"],
            )

            FileVersion.objects.filter(
                file=resource_file,
                is_current=True,
            ).update(is_current=False)

            version = FileVersion.objects.create(
                file=resource_file,
                stored_path=stored["stored_path"],
                original_name=uploaded_file.name.replace("\\", "/").rsplit("/", 1)[-1][:255],
                size=stored["size"],
                sha256=stored["sha256"],
                is_current=True,
                uploaded_by=request.user,
            )
    except Exception:
        saved_path.unlink(missing_ok=True)
        raise

    return Response(
        {
            "id": version.id,
            "resource_id": resource.id,
            "file_type": stored["file_type"],
            "original_name": version.original_name,
            "size": version.size,
            "sha256": version.sha256,
            "uploaded_at": version.uploaded_at,
        },
        status=status.HTTP_201_CREATED,
    )