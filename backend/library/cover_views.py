from django.db import transaction
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from PIL import Image
from rest_framework.exceptions import APIException, NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from users.permissions import IsLibrarianOrAdmin

from . import access
from .cover_storage import (
    MAX_COVER_BYTES, cover_path, cover_url, encode_cover, is_cover_key, remove_cover, store_cover,
)
from .delivery_views import IgnoreClientContentNegotiation
from .models import Resource


class CoverTooLarge(APIException):
    status_code = 413
    default_code = "file_too_large"
    default_detail = "حجم تصویر جلد باید حداکثر ۵ مگابایت باشد."


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class ResourceCoverView(APIView):
    parser_classes = [MultiPartParser]
    content_negotiation_class = IgnoreClientContentNegotiation
    http_method_names = ["get", "head", "put", "options"]

    def get_permissions(self):
        if self.request.method == "PUT":
            return [IsAuthenticated(), IsLibrarianOrAdmin()]
        return [AllowAny()]

    def get(self, request, resource_id):
        resource = get_object_or_404(
            Resource.objects.prefetch_related("categories"), pk=resource_id, is_deleted=False,
        )
        if not access.get_access_context(request).can_see(resource) or not is_cover_key(resource.cover_image):
            raise NotFound()
        try:
            handle = cover_path(resource.cover_image).open("rb")
        except (OSError, ValueError, RuntimeError):
            raise NotFound() from None
        response = FileResponse(handle, content_type="image/webp")
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    def put(self, request, resource_id):
        resources = Resource.objects.filter(pk=resource_id, is_deleted=False)
        access.require_manageable(request, get_object_or_404(resources))
        upload = request.FILES.get("cover")
        if upload is None:
            raise ValidationError({"cover": ["تصویر جلد را انتخاب کنید."]})
        if upload.size > MAX_COVER_BYTES:
            raise CoverTooLarge()
        try:
            content = encode_cover(upload)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            raise ValidationError({"cover": ["یک تصویر سالم JPG، PNG یا WebP با ابعاد مناسب انتخاب کنید."]}) from None

        key = None
        try:
            with transaction.atomic(durable=True):
                resource = get_object_or_404(resources.select_for_update())
                access.require_manageable(request, resource)
                previous = resource.cover_image
                key = store_cover(content)
                resource.cover_image = key
                resource.save(update_fields=["cover_image", "updated_at"])
                transaction.on_commit(lambda: remove_cover(previous), robust=True)
        except Exception:
            if key:
                remove_cover(key)
            raise
        return Response({"cover_image": cover_url(resource), "updated_at": resource.updated_at})
