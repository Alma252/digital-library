import csv
import io
from hashlib import sha256
from pathlib import Path

from django.db import IntegrityError, connection, transaction
from django.db.models import Func, TextField, Value
from django.db.models.functions import Trim
from django.http import HttpResponse
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsLibrarianOrAdmin

from . import access
from .audit import log_action
from .file_storage import UnsupportedFileType
from .models import Author, Category, Resource, Tag
from .resource_similarity import ISBN_IGNORED, TITLE_IGNORED, similarity_warnings
from .serializers import ResourceWriteSerializer
from .sql_normalize import normalized_expression
from .text_normalize import normalize_fa

COLUMNS = (
    "title", "authors", "categories", "tags", "publisher", "publication_year",
    "calendar", "language", "description", "keywords", "isbn", "access_policy",
)
MAX_BYTES = 1024 * 1024
MAX_ROWS = 200
CSV_ERROR_KEYS = {"author_ids": "authors", "category_ids": "categories", "tag_ids": "tags"}
# A description can occupy most of the allowed file. Bound the reader by the
# same byte limit as the upload so its lower default does not reject such rows.
if csv.field_size_limit() < MAX_BYTES:
    csv.field_size_limit(MAX_BYTES)


class CsvTooLarge(APIException):
    status_code = 413
    default_code = "file_too_large"
    default_detail = "حجم فایل CSV بیش از یک مگابایت است."
    extra = {"max_size_bytes": MAX_BYTES}


def file_error(message):
    return ValidationError({"file": [message]})


def read_rows(upload):
    if upload is None:
        raise file_error("ارسال فایل الزامی است.")
    if Path(upload.name).suffix.lower() != ".csv":
        raise UnsupportedFileType("فقط فایل CSV پذیرفته می‌شود.")
    if upload.size > MAX_BYTES:
        raise CsvTooLarge()
    raw = upload.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise CsvTooLarge()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise file_error("کدگذاری فایل باید UTF-8 باشد.")

    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    rows = []
    try:
        header = [cell.strip() for cell in next(reader, [])]
        if "title" not in header or len(set(header)) != len(header) or set(header) - set(COLUMNS):
            raise file_error("ستون title الزامی است و ستون ناشناخته یا تکراری مجاز نیست.")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not any(cell.strip() for cell in cells):
                continue
            if len(rows) == MAX_ROWS:
                raise file_error("فایل حداکثر می‌تواند ۲۰۰ ردیف داده داشته باشد.")
            rows.append((line, dict(zip(header, (cell.strip() for cell in cells))), len(cells) == len(header)))
    except csv.Error:
        raise file_error("ساختار فایل CSV نامعتبر است.")
    return rows


def split_names(value):
    return [name.strip() for name in value.split("|") if name.strip()]


def named_ids(rows, column, model):
    wanted = {normalize_fa(name) for _, row, _ in rows for name in split_names(row.get(column, ""))}
    if not wanted:
        return {}
    return {
        key: pk for pk, name in model.objects.order_by("-pk").values_list("pk", "name").iterator()
        if (key := normalize_fa(name)) in wanted
    }


def lookup_names(row, column, ids):
    found = []
    missing = []
    for name in split_names(row.get(column, "")):
        pk = ids.get(normalize_fa(name))
        if pk is None:
            missing.append(name)
        else:
            found.append(pk)
    if missing:
        raise ValidationError({column: [f"نام یافت نشد: {name}" for name in missing]})
    return list(dict.fromkeys(found))


def lock_bulk_keys(title, isbn, authors):
    # Identical keys serialize across concurrent imports. Lock in sorted order
    # because a row may share its title, ISBN or authors with different rows.
    keys = [("author", normalize_fa(name)) for name in authors]
    for field, value, ignored in (("title", title, TITLE_IGNORED), ("isbn", isbn, ISBN_IGNORED)):
        normalized = normalize_fa(value).translate(str.maketrans("", "", ignored))
        if normalized:
            keys.append((field, normalized))
    lock_ids = {
        int.from_bytes(sha256(f"bulk:{field}:{key}".encode()).digest()[:8], "big", signed=True)
        for field, key in keys
    }
    with connection.cursor() as cursor:
        for lock_id in sorted(lock_ids):
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [lock_id])


def ensure_author(name):
    key = normalize_fa(name)
    normalized_name = Trim(Func(
        normalized_expression("name"), Value(" +"), Value(" "), Value("g"),
        function="REGEXP_REPLACE", output_field=TextField(),
    ))
    existing = Author.objects.alias(normalized_name=normalized_name).filter(
        normalized_name=key,
    ).order_by("pk").first()
    if existing is not None:
        return existing
    return Author.objects.get_or_create(name=name)[0]


def import_row(request, ctx, fields, has_all_columns, category_ids, tag_ids, allow_similar):
    if not has_all_columns:
        raise ValidationError({"non_field_errors": ["تعداد ستون‌های ردیف با سرستون برابر نیست."]})
    data = {field: value for field, value in fields.items()
            if field not in {"authors", "categories", "tags"} and (value or field == "title")}
    data["category_ids"] = lookup_names(fields, "categories", category_ids)
    data["tag_ids"] = lookup_names(fields, "tags", tag_ids)
    authors = split_names(fields.get("authors", ""))
    max_name = Author._meta.get_field("name").max_length
    if any(len(name) > max_name or not normalize_fa(name) or "\x00" in name for name in authors):
        raise ValidationError({"authors": ["یک یا چند نام نویسنده نامعتبر است."]})
    serializer = ResourceWriteSerializer(data=data, context={"request": request})
    serializer.is_valid(raise_exception=True)
    title = serializer.validated_data["title"]
    isbn = serializer.validated_data.get("isbn", "")
    with transaction.atomic():
        lock_bulk_keys(title, isbn, authors)
        warnings = similarity_warnings(title, isbn, ctx=ctx)
        if warnings and not allow_similar:
            return None, warnings
        author_objects = [ensure_author(name) for name in authors]
        resource = serializer.save(created_by=request.user, status=Resource.Status.DRAFT, authors=author_objects)
    return str(resource.pk), warnings


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsLibrarianOrAdmin])
def bulk_template(request):
    response = HttpResponse("\ufeff" + ",".join(COLUMNS) + "\r\n", content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="resource-import-template.csv"'
    return response


@transaction.non_atomic_requests
@api_view(["POST"])
@permission_classes([IsAuthenticated, IsLibrarianOrAdmin])
@parser_classes([MultiPartParser])
def bulk_resources(request):
    allow_similar = request.data.get("allow_similar", "false")
    if allow_similar not in {"true", "false"}:
        raise ValidationError({"allow_similar": ["مقدار باید true یا false باشد."]})
    rows = read_rows(request.FILES.get("file"))
    ctx = access.get_access_context(request)
    category_ids = named_ids(rows, "categories", Category)
    tag_ids = named_ids(rows, "tags", Tag)
    counts = dict.fromkeys(("created", "skipped", "rejected"), 0)
    results = []
    for line, fields, has_all_columns in rows:
        resource_id, errors, warnings = None, None, []
        try:
            resource_id, warnings = import_row(
                request, ctx, fields, has_all_columns, category_ids, tag_ids, allow_similar == "true",
            )
        except ValidationError as exc:
            errors = {CSV_ERROR_KEYS.get(key, key): value for key, value in exc.detail.items()}
        except IntegrityError:
            errors = {"non_field_errors": ["ذخیرهٔ ردیف به‌دلیل تغییر هم‌زمان داده‌ها ناموفق بود."]}
        status = "rejected" if errors else "created" if resource_id else "skipped"
        counts[status] += 1
        results.append({
            "row": line, "title": fields.get("title", ""), "status": status, "resource_id": resource_id,
            "errors": errors, "warnings": warnings,
        })
    log_action(
        request.user, "resource.bulk_import", "resource",
        note=" ".join(f"{key}={value}" for key, value in counts.items()),
    )
    return Response({"total": len(rows), **counts, "rows": results})
