from pathlib import Path

from django.conf import settings
from django.db import connection, transaction
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsLibrarianOrAdmin

from . import access
from .file_storage import store_uploaded_file
from .models import FileVersion, Resource, ResourceFile


class DuplicateFile(APIException):
    status_code = 409
    default_code = "duplicate_file"
    default_detail = "این فایل قبلاً در سامانه ثبت شده است."

    def __init__(self, existing_resource_id):
        super().__init__()
        self.extra = {"existing_resource_id": str(existing_resource_id)}


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsLibrarianOrAdmin])
@parser_classes([MultiPartParser, FormParser])
def upload_resource_file(request, resource_id):
    resources = Resource.objects.filter(is_deleted=False)
    access.require_manageable(request, get_object_or_404(resources, pk=resource_id))

    uploaded_file = request.FILES.get("file")
    if uploaded_file is None:
        raise ValidationError({"file": ["ارسال فایل الزامی است."]})

    stored = store_uploaded_file(uploaded_file)
    saved_path = Path(settings.PRIVATE_FILE_STORAGE_ROOT) / stored["stored_path"]

    try:
        with transaction.atomic():
            # Serialize matching hashes even when the requests target different resources.
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT pg_advisory_xact_lock(%s)", [int(stored["sha256"][:15], 16)]
                )

            # Also serialize different uploads targeting the same resource.
            resource = get_object_or_404(resources.select_for_update(), pk=resource_id)
            access.require_manageable(request, resource)
            duplicate = (
                FileVersion.objects.filter(sha256=stored["sha256"])
                .select_related("file")
                .order_by("pk")
                .first()
            )
            if duplicate is not None:
                raise DuplicateFile(duplicate.file.resource_id)

            resource_file, _ = ResourceFile.objects.get_or_create(
                resource=resource, file_type=stored["file_type"]
            )
            resource_file.versions.filter(is_current=True).update(is_current=False)
            version = resource_file.versions.create(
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
            "id": resource_file.pk,
            "original_name": version.original_name,
            "file_type": resource_file.file_type,
            "size": version.size,
            "processing_status": "ready",
        },
        status=status.HTTP_201_CREATED,
    )
