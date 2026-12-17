from django.db import transaction
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import APIException, NotFound
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsLibrarianOrAdmin

from . import access
from .audit import log_action
from .extraction import STATUS, is_stale
from .models import FileVersion, Resource


class AlreadyProcessing(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "already_processing"
    default_detail = "این فایل همین حالا در حال پردازش است."


def requeue_version(resource_id, file_id):
    with transaction.atomic():
        version = (
            FileVersion.objects.select_for_update(of=("self",))
            .filter(
                file_id=file_id,
                file__resource_id=resource_id,
                file__resource__is_deleted=False,
                is_current=True,
            )
            .first()
        )
        if version is None:
            raise NotFound()
        if version.extraction_status == STATUS.PROCESSING and not is_stale(version):
            raise AlreadyProcessing()
        version.extraction_status = STATUS.PENDING
        version.extraction_error = ""
        version.extraction_started_at = None
        version.extracted_at = None
        version.save(update_fields=[
            "extraction_status", "extraction_error", "extraction_started_at", "extracted_at",
        ])
        return version


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsLibrarianOrAdmin])
def request_extraction(request, resource_id, file_id):
    """اجرای دوباره‌ی استخراج متن؛ خود پردازش را دستور process_extractions انجام می‌دهد."""
    resource = get_object_or_404(Resource.objects.filter(is_deleted=False), pk=resource_id)
    access.require_manageable(request, resource)
    try:
        requeue_version(resource_id, file_id)
    except AlreadyProcessing:
        log_action(
            request.user, "file.extract", "file", file_id,
            success=False, note="درخواست رد شد: در حال پردازش است",
        )
        raise
    log_action(request.user, "file.extract", "file", file_id, note="درخواست اجرای دوباره")
    return Response(
        {"id": file_id, "extraction_status": STATUS.PENDING.value},
        status=status.HTTP_202_ACCEPTED,
    )
