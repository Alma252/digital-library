from django.db import transaction
from django.http import FileResponse
from django.utils.decorators import method_decorator
from PIL import Image
from rest_framework.exceptions import APIException, NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from library.delivery_views import IgnoreClientContentNegotiation

from .avatar_storage import (
    MAX_AVATAR_BYTES, avatar_path, encode_avatar, is_avatar_key, remove_avatar, store_avatar,
)


class AvatarTooLarge(APIException):
    status_code = 413
    default_code = "file_too_large"
    default_detail = "حجم عکس پروفایل باید حداکثر ۲ مگابایت باشد."

    def __init__(self):
        super().__init__()
        self.extra = {"max_size_bytes": MAX_AVATAR_BYTES}


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class AvatarView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser]
    content_negotiation_class = IgnoreClientContentNegotiation
    http_method_names = ["get", "put", "delete", "options"]

    def get(self, request):
        if not is_avatar_key(request.user.avatar):
            raise NotFound()
        try:
            handle = avatar_path(request.user.avatar).open("rb")
        except (OSError, ValueError, RuntimeError):
            raise NotFound() from None
        response = FileResponse(handle, content_type="image/webp")
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    def put(self, request):
        upload = request.FILES.get("avatar")
        if upload is None:
            raise ValidationError({"avatar": ["عکس پروفایل را انتخاب کنید."]})
        if upload.size > MAX_AVATAR_BYTES:
            raise AvatarTooLarge()
        try:
            content = encode_avatar(upload)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            raise ValidationError({"avatar": ["یک تصویر سالم JPG، PNG یا WebP انتخاب کنید."]}) from None

        key = None
        try:
            with transaction.atomic(durable=True):
                user = type(request.user).objects.select_for_update().get(pk=request.user.pk)
                previous = user.avatar
                key = store_avatar(content)
                user.avatar = key
                user.save(update_fields=["avatar"])
                transaction.on_commit(lambda: remove_avatar(previous), robust=True)
        except Exception:
            if key:
                remove_avatar(key)
            raise
        return Response({"has_avatar": True})

    def delete(self, request):
        with transaction.atomic():
            user = type(request.user).objects.select_for_update().get(pk=request.user.pk)
            previous = user.avatar
            if previous:
                user.avatar = ""
                user.save(update_fields=["avatar"])
                transaction.on_commit(lambda: remove_avatar(previous), robust=True)
        return Response(status=204)
