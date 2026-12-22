import logging
import unicodedata
from pathlib import Path
from urllib.parse import quote

from django.conf import settings
from django.http import FileResponse, HttpResponse
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError
from rest_framework.negotiation import BaseContentNegotiation
from rest_framework.permissions import AllowAny
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from .access import get_access_context
from .models import AccessGrant, FileVersion, Resource, UsageEvent
from .previews import PreviewError, build_preview

logger = logging.getLogger(__name__)
Op = AccessGrant.Operation

CONTENT_TYPES = {"pdf": "application/pdf", "epub": "application/epub+zip"}


class IgnoreClientContentNegotiation(BaseContentNegotiation):
    """هدر Accept مرورگر (مثلاً application/pdf) نباید ۴۰۶ بسازد؛ خطاها همیشه JSON هستند."""

    def select_parser(self, request, parsers):
        return parsers[0]

    def select_renderer(self, request, renderers, format_suffix=None):
        return (renderers[0], renderers[0].media_type)


def pick_version(resource, raw_file):
    """نسخه‌ی جاری فایل انتخاب‌شده؛ بدون ?file= فایلی با کمترین شناسه."""
    file_id = None
    if raw_file is not None:
        if not (raw_file.isascii() and raw_file.isdigit() and len(raw_file) <= 9):
            raise ValidationError({"file": ["شناسه‌ی فایل باید عدد صحیح باشد."]})
        file_id = int(raw_file)
    versions = (
        FileVersion.objects.filter(file__resource=resource, is_current=True)
        .select_related("file")
        .order_by("file_id", "id")
    )
    if file_id is not None:
        versions = versions.filter(file_id=file_id)
    return versions.first()


def resolve_stored_path(version):
    """مسیر واقعی فایل؛ هر چیز بیرون از پوشه‌ی خصوصی یا ناموجود ← None."""
    root = Path(settings.PRIVATE_FILE_STORAGE_ROOT).resolve()
    path = (root / version.stored_path).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return None
    return path


def safe_file_name(version):
    """نام اصلی فایل بدون مسیر، کنترل‌کاراکتر و گیومه (ZWNJ و حروف فارسی سالم می‌ماند)."""
    name = (version.original_name or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(
        ch for ch in name if ch != '"' and unicodedata.category(ch) != "Cc"
    ).strip().strip(".")
    extension = f".{version.file.file_type}"
    if not name.lower().endswith(extension):
        name = (name or "file") + extension
    if len(name) > 255:
        name = name[: 255 - len(extension)] + extension
    return name


def content_disposition(inline, name):
    kind = "inline" if inline else "attachment"
    try:
        name.encode("ascii")
        fallback = name
    except UnicodeEncodeError:
        fallback = "file" + Path(name).suffix
    fallback = fallback.replace("\\", "_")
    value = f'{kind}; filename="{fallback}"'
    if fallback != name:
        value += f"; filename*=UTF-8''{quote(name, safe='')}"
    return value


def record_event(resource, user, kind, success):
    # شکست ثبت آمار نباید خواندن فایل را خراب کند
    try:
        UsageEvent.objects.create(resource=resource, user=user, kind=kind, success=success)
    except Exception:
        logger.exception("Could not record usage event")


class ResourceFileView(APIView):
    """پایه‌ی read، download و preview.

    ترتیب بررسی: توکن (۴۰۱ در احراز هویت) ← دیده‌نشدن منبع ۴۰۴ ← نبود مجوز همان عملیات ۴۰۳
    ← پارامتر file (۴۰۰ یا ۴۰۴) ← فایل. هدر Authorization برای منبع عمومی اختیاری است (مهمان).
    """

    permission_classes = [AllowAny]
    content_negotiation_class = IgnoreClientContentNegotiation
    http_method_names = ["get", "options"]  # HEAD عمداً نه: رویداد استفاده دو بار ثبت می‌شد

    operation = None  # هر زیرکلاس عملیات خودش را تعیین می‌کند
    event_kind = ""
    inline = True

    def get(self, request, resource_id):
        resource = (
            Resource.objects.filter(pk=resource_id, is_deleted=False)
            .prefetch_related("categories")
            .first()
        )
        ctx = get_access_context(request)
        if resource is None or not ctx.can_see(resource):
            raise NotFound()  # وجود منبع فاش نمی‌شود
        if self.operation is None or not ctx.allows(resource, self.operation):
            raise PermissionDenied()
        return self.deliver(request, resource)

    def deliver(self, request, resource):
        version = pick_version(resource, request.query_params.get("file"))
        if version is None:
            raise NotFound()  # فایل ندارد یا file نامعتبر برای این منبع؛ رویداد ساخته نمی‌شود
        user = request.user if request.user.is_authenticated else None

        path = resolve_stored_path(version)
        handle = None
        if path is not None:
            try:
                handle = path.open("rb")
            except OSError:
                handle = None
        if handle is None:
            record_event(resource, user, self.event_kind, False)
            raise NotFound()

        record_event(resource, user, self.event_kind, True)
        response = FileResponse(
            handle,
            content_type=CONTENT_TYPES.get(version.file.file_type, "application/octet-stream"),
        )
        response["Content-Disposition"] = content_disposition(self.inline, safe_file_name(version))
        response["Content-Length"] = str(path.stat().st_size)
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response


class ResourceReadView(ResourceFileView):
    operation = Op.READ
    event_kind = UsageEvent.Kind.READ
    inline = True


class ResourceDownloadView(ResourceFileView):
    operation = Op.DOWNLOAD
    event_kind = UsageEvent.Kind.DOWNLOAD
    inline = False


class PreviewUnavailable(APIException):
    status_code = 404
    default_code = "preview_unavailable"
    default_detail = "پیش‌نمایش این فایل در دسترس نیست."


class ResourcePreviewThrottle(SimpleRateThrottle):
    scope = "resource_preview"

    def get_rate(self):
        return settings.RESOURCE_PREVIEW_THROTTLE_RATE

    def get_cache_key(self, request, view):
        user = request.user
        ident = user.pk if user and user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class ResourcePreviewView(ResourceFileView):
    """بخش کوچکی از فایل جاری (قرارداد ۲.۲). رویداد استفاده نمی‌سازد."""

    operation = Op.PREVIEW
    throttle_classes = [ResourcePreviewThrottle]

    def deliver(self, request, resource):
        version = pick_version(resource, request.query_params.get("file"))
        if version is None:
            raise NotFound()
        path = resolve_stored_path(version)
        if path is None:
            raise NotFound()
        try:
            preview = build_preview(path, version.file.file_type)
        except PreviewError:
            logger.warning("Preview could not be built", exc_info=True)
            raise PreviewUnavailable()
        response = HttpResponse(preview.content, content_type=preview.content_type)
        response["Content-Disposition"] = content_disposition(True, "preview-" + safe_file_name(version))
        response["Content-Length"] = str(len(preview.content))
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        if preview.pages is not None:
            response["X-Preview-Pages"] = str(preview.pages)
            response["X-Preview-Total-Pages"] = str(preview.total_pages)
        return response
