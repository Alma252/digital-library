from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .file_storage import store_uploaded_file
from .models import FileVersion, Resource, ResourceFile


class DuplicateFile(APIException):
    status_code = 409
    default_detail = "This file has already been uploaded for this resource."
    default_code = "duplicate_file"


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

    if not (
        request.user.is_superuser
        or role in {"admin", "librarian"}
    ):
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