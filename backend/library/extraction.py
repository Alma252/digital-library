import logging
import posixpath
import zipfile
from collections import Counter
from datetime import timedelta
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

from defusedxml.ElementTree import ParseError, fromstring
from django.conf import settings
from django.contrib.postgres.search import SearchVector
from django.db import DataError, OperationalError, transaction
from django.db.models import Q, TextField, Value
from django.utils import timezone

from .audit import log_action
from .models import FileText, FileVersion
from .search_index import SEARCH_CONFIG
from .text_normalize import normalize_fa

logger = logging.getLogger(__name__)
STATUS = FileVersion.ExtractionStatus

EPUB_MAX_MEMBER_BYTES = 20 * 1024 * 1024
EPUB_MAX_TOTAL_BYTES = 200 * 1024 * 1024
TEXT_MEDIA_TYPES = {"application/xhtml+xml", "text/html"}


class ExtractionError(Exception):
    """پیام این خطا برای کتابدار نمایش داده می‌شود؛ باید کوتاه باشد و مسیر یا جزئیات سرور نداشته باشد."""


def _max_chars():
    return getattr(settings, "EXTRACTION_MAX_CHARS", 2_000_000)


def _too_long():
    return ExtractionError("حجم متن استخراج‌شده از سقف مجاز بیشتر است.")


# ---------- PDF ----------


def _extract_pdf(path):
    from pypdf import PdfReader

    try:
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            try:
                unlocked = reader.decrypt("")
            except Exception:
                unlocked = 0
            if not unlocked:
                raise ExtractionError("فایل PDF رمزگذاری شده است.")
        parts, total = [], 0
        for page in reader.pages:
            chunk = (page.extract_text() or "").replace("\x00", "")
            total += len(chunk)
            if total > _max_chars():
                raise _too_long()
            parts.append(chunk)
        return "\n".join(parts)
    except ExtractionError:
        raise
    except Exception:
        logger.warning("PDF extraction failed", exc_info=True)
        raise ExtractionError("خواندن فایل PDF ناموفق بود.")


# ---------- EPUB ----------


def _local(tag):
    return tag.rsplit("}", 1)[-1]


class _TextCollector(HTMLParser):
    BLOCK = {
        "p", "div", "br", "li", "tr", "section", "article", "blockquote",
        "h1", "h2", "h3", "h4", "h5", "h6",
    }
    SKIP = {"script", "style", "head"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self._skip += 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP:
            self._skip = max(0, self._skip - 1)
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def _read_member(archive, name, budget):
    info = archive.getinfo(name)
    if info.file_size > EPUB_MAX_MEMBER_BYTES:
        raise ExtractionError("یکی از بخش‌های EPUB بیش از حد بزرگ است.")
    budget[0] += info.file_size
    if budget[0] > EPUB_MAX_TOTAL_BYTES:
        raise ExtractionError("حجم محتوای EPUB از سقف مجاز بیشتر است.")
    return archive.read(info)


def _extract_epub(path):
    budget = [0]
    try:
        with zipfile.ZipFile(path) as archive:
            names = set(archive.namelist())
            container = fromstring(_read_member(archive, "META-INF/container.xml", budget))
            opf_path = next(
                (el.get("full-path") for el in container.iter()
                 if _local(el.tag) == "rootfile" and el.get("full-path")),
                None,
            )
            if not opf_path or opf_path not in names:
                raise ExtractionError("ساختار فایل EPUB معتبر نیست.")
            package = fromstring(_read_member(archive, opf_path, budget))
            manifest = {
                el.get("id"): (el.get("href"), el.get("media-type"))
                for el in package.iter() if _local(el.tag) == "item"
            }
            spine = [el.get("idref") for el in package.iter() if _local(el.tag) == "itemref"]
            base = posixpath.dirname(opf_path)

            parts, total = [], 0
            for idref in spine:
                href, media_type = manifest.get(idref, (None, None))
                if not href or media_type not in TEXT_MEDIA_TYPES:
                    continue
                member = posixpath.normpath(posixpath.join(base, unquote(href.split("#")[0])))
                if member.startswith("..") or member not in names:
                    continue  # مسیر بیرون از فایل یا ناموجود: نادیده گرفته می‌شود
                collector = _TextCollector()
                collector.feed(_read_member(archive, member, budget).decode("utf-8-sig", errors="replace"))
                chunk = "".join(collector.parts).replace("\x00", "")
                total += len(chunk)
                if total > _max_chars():
                    raise _too_long()
                parts.append(chunk)
            return "\n".join(parts)
    except ExtractionError:
        raise
    except (zipfile.BadZipFile, KeyError, ParseError, ValueError, OSError, RuntimeError):
        logger.warning("EPUB extraction failed", exc_info=True)
        raise ExtractionError("خواندن فایل EPUB ناموفق بود.")


def extract_text(path, file_type):
    if file_type == "pdf":
        text = _extract_pdf(path)
    elif file_type == "epub":
        text = _extract_epub(path)
    else:
        raise ExtractionError("نوع فایل پشتیبانی نمی‌شود.")
    text = text.replace("\x00", "")  # PostgreSQL نویسه‌ی NUL را در متن نمی‌پذیرد
    if len(text) > _max_chars():
        raise _too_long()
    return text


# ---------- صف و ثبت نتیجه ----------


def resolve_stored_path(version):
    root = Path(settings.PRIVATE_FILE_STORAGE_ROOT).resolve()
    path = (root / version.stored_path).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ExtractionError("فایل روی سرور پیدا نشد.")
    return path


def stale_before(now=None):
    minutes = getattr(settings, "EXTRACTION_STALE_MINUTES", 30)
    return (now or timezone.now()) - timedelta(minutes=minutes)


def is_stale(version, now=None):
    started = version.extraction_started_at
    return started is None or started < stale_before(now)


def claim_next_version(now=None):
    """یک نسخه‌ی جاریِ در صف (یا processing کهنه) را قفل و processing می‌کند؛ بدون کار ← None."""
    now = now or timezone.now()
    with transaction.atomic():
        version = (
            FileVersion.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("file")
            .filter(is_current=True, file__resource__is_deleted=False)
            .filter(
                Q(extraction_status=STATUS.PENDING)
                | Q(extraction_status=STATUS.PROCESSING, extraction_started_at__lt=stale_before(now))
            )
            .order_by("uploaded_at", "id")
            .first()
        )
        if version is None:
            return None
        version.extraction_status = STATUS.PROCESSING
        version.extraction_error = ""
        version.extraction_started_at = now
        version.save(update_fields=["extraction_status", "extraction_error", "extraction_started_at"])
        return version


def finish_version(version, status, text=None, error=""):
    """نتیجه را فقط اگر claim هنوز همین worker باشد ذخیره می‌کند؛ وگرنه None (نتیجه دور ریخته می‌شود)."""
    with transaction.atomic():
        current = (
            FileVersion.objects.select_for_update(of=("self",))
            .filter(
                pk=version.pk,
                extraction_status=STATUS.PROCESSING,
                extraction_started_at=version.extraction_started_at,
            )
            .first()
        )
        if current is None:
            return None  # در این فاصله دوباره در صف گذاشته شده یا worker دیگری برداشته است
        if status == STATUS.DONE:
            normalized = normalize_fa(text)
            try:
                with transaction.atomic():
                    FileText.objects.update_or_create(
                        version=current,
                        defaults={"text": text, "normalized_text": normalized, "char_count": len(text)},
                    )
                    FileText.objects.filter(version=current).update(
                        search_vector=SearchVector(
                            Value(normalized, output_field=TextField()), config=SEARCH_CONFIG
                        )
                    )
            except (DataError, OperationalError):
                status = STATUS.FAILED
                error = "نمایه‌سازی متن ناموفق بود (احتمالاً متن بسیار بزرگ است)."
        if status != STATUS.DONE:
            FileText.objects.filter(version=current).delete()
        current.extraction_status = status
        current.extraction_error = error[:200]
        current.extracted_at = timezone.now() if status in (STATUS.DONE, STATUS.NO_TEXT) else None
        current.save(update_fields=["extraction_status", "extraction_error", "extracted_at"])
        return status


def process_version(version):
    try:
        text = extract_text(resolve_stored_path(version), version.file.file_type)
    except ExtractionError as exc:
        status, error, text = STATUS.FAILED, str(exc), None
    except Exception:
        logger.exception("Unexpected extraction error")
        status, error, text = STATUS.FAILED, "پردازش فایل ناموفق بود.", None
    else:
        minimum = getattr(settings, "EXTRACTION_MIN_TEXT_CHARS", 20)
        if len("".join(text.split())) < minimum:
            status, error, text = STATUS.NO_TEXT, "", None
        else:
            status, error = STATUS.DONE, ""
    result = finish_version(version, status, text, error)
    if result is not None:
        # فقط وضعیت و پیام کوتاه ثبت می‌شود؛ هرگز متن فایل
        log_action(
            None, "file.extract", "file", version.file_id,
            success=result in (STATUS.DONE, STATUS.NO_TEXT),
            note=error or ("بدون متن قابل استخراج" if result == STATUS.NO_TEXT else ""),
        )
    return result


def run_pending_extractions(limit=20):
    counts = Counter()
    for _ in range(limit):
        version = claim_next_version()
        if version is None:
            break
        result = process_version(version)
        counts[getattr(result, "value", result) if result is not None else "skipped"] += 1
    return dict(counts)
