import logging
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from rest_framework import serializers
from rest_framework.exceptions import APIException
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from users.permissions import IsAdmin

from .audit import log_action
from .cover_storage import is_cover_key
from .models import FileVersion, Resource

logger = logging.getLogger(__name__)


class NotDeleted(APIException):
    status_code = 409
    default_code = "not_deleted"
    default_detail = "ابتدا منبع را حذف نرم کنید."


class PurgeConfirmation(serializers.Serializer):
    confirm_title = serializers.CharField(max_length=500)


def remove_files(paths):
    root = Path(settings.PRIVATE_FILE_STORAGE_ROOT).resolve()
    removed = failed = 0
    for stored_path in paths:
        path = root / stored_path
        try:
            parent = path.parent.resolve()
            if not parent.is_relative_to(root) or path.name in {"", ".", ".."}:
                raise ValueError("Invalid private file path")
            (parent / path.name).unlink()
        except (OSError, ValueError, RuntimeError):
            failed += 1
            logger.exception("Could not remove private file %r after purge", stored_path)
        else:
            removed += 1
    return removed, failed


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class ResourcePurgeView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]
    http_method_names = ["delete", "options"]

    def handle_exception(self, exc):
        response = super().handle_exception(exc)
        if self.request.method == "DELETE" and 400 <= response.status_code < 500:
            log_action(
                self.request.user, "resource.purge", "resource", self.kwargs["resource_id"],
                success=False, note=f"http_status={response.status_code}",
            )
        return response

    def delete(self, request, resource_id):
        # The response reports disk results, so commit before removing files.
        with transaction.atomic(durable=True):
            resource = get_object_or_404(Resource.objects.select_for_update(), pk=resource_id)
            if not resource.is_deleted:
                raise NotDeleted()
            confirmation = PurgeConfirmation(data=request.data)
            confirmation.is_valid(raise_exception=True)
            if confirmation.validated_data["confirm_title"] != resource.title:
                raise serializers.ValidationError(
                    {"confirm_title": ["عنوان تأیید باید دقیقاً با عنوان منبع برابر باشد."]}
                )
            paths = set(FileVersion.objects.filter(file__resource_id=resource_id)
                        .values_list("stored_path", flat=True))
            if is_cover_key(resource.cover_image):
                paths.add(resource.cover_image)
            resource.delete()
            log_action(
                request.user, "resource.purge", "resource", resource_id,
                note=f"files={len(paths)}",
            )

        removed, failed = remove_files(paths)
        return Response({"id": str(resource_id), "removed_files": removed, "failed_files": failed})
