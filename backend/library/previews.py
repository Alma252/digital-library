import io
import posixpath
import re
import uuid
import zipfile
import zlib
from dataclasses import dataclass
from urllib.parse import unquote
from xml.sax.saxutils import escape

from defusedxml.ElementTree import ParseError, fromstring
from django.conf import settings

from .extraction import (
    TEXT_MEDIA_TYPES, ExtractionError, _local, _read_member, _TextCollector,
)

_ILLEGAL_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
_LANGUAGE = re.compile(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$")
EPUB_MODIFIED = "2026-01-01T00:00:00Z"  # ثابت؛ خروجی هر بار برای ورودی یکسان یکسان است


class PreviewError(Exception):
    """پیش‌نمایش ساخته نشد (فایل خراب، رمزگذاری‌شده، بدون متن یا بیش از حد بزرگ)."""


@dataclass
class Preview:
    content: bytes
    content_type: str
    pages: int | None = None
    total_pages: int | None = None


def _setting(name, default):
    return getattr(settings, name, default)


def _checked(preview):
    if len(preview.content) > _setting("PREVIEW_MAX_BYTES", 20 * 1024 * 1024):
        raise PreviewError("preview too large")
    return preview


# ---------- PDF ----------


def pdf_page_count(total):
    """۲۰٪ صفحه‌ها (گرد به پایین)، حداقل ۱ و حداکثر PREVIEW_PDF_MAX_PAGES."""
    return min(_setting("PREVIEW_PDF_MAX_PAGES", 5), max(1, total // 5))


# فقط کلیدهایی از صفحه که برای نمایش آن لازم‌اند؛ لینک، یادداشت، اکشن، پیوست و فراداده کپی نمی‌شوند
_PAGE_KEYS = {
    "/Type", "/Parent", "/Contents", "/Resources", "/Group", "/Rotate", "/UserUnit",
    "/MediaBox", "/CropBox", "/BleedBox", "/TrimBox", "/ArtBox",
}
_PRIVATE_KEYS = ("/Metadata", "/PieceInfo", "/AF")
# عملگر محتوای PDF ← دسته‌ای از Resources که نامش را صدا می‌زند
_NAME_OPERATORS = {
    b"Do": "/XObject", b"Tf": "/Font", b"gs": "/ExtGState", b"sh": "/Shading",
    b"cs": "/ColorSpace", b"CS": "/ColorSpace", b"scn": "/Pattern", b"SCN": "/Pattern",
    b"BDC": "/Properties", b"DP": "/Properties",
}
# فضای رنگ‌هایی که بدون صدا زدن نام استفاده می‌شوند
_IMPLICIT_NAMES = {"/ColorSpace": {"/DefaultGray", "/DefaultRGB", "/DefaultCMYK"}}


def _resolve(value):
    return value.get_object() if value is not None else None


class _ResourcePruner:
    """از Resources فقط مدخل‌هایی را نگه می‌دارد که محتوای صفحه‌های پیش‌نمایش صدا می‌زند.

    صفحه‌های یک PDF می‌توانند یک Resources مشترک داشته باشند؛ کپی کامل آن، تصویرها و
    متن صفحه‌های دیگر را هم داخل پیش‌نمایش می‌برد. دیکشنری مشترک تغییر نمی‌کند و برای
    هر صاحب محتوا نسخه‌ی تازه ساخته می‌شود.
    """

    def __init__(self, pdf):
        self.pdf = pdf
        self.done = set()  # اشیایی که Resources خودشان یک‌بار هرس شده (جلوی حلقه را هم می‌گیرد)

    def prune(self, resources, streams):
        from pypdf.generic import DictionaryObject, NameObject

        used = {}
        self._walk(streams, resources, used)
        pruned = DictionaryObject()
        for category in resources:
            entries = _resolve(resources.raw_get(category))
            if not isinstance(entries, DictionaryObject):  # /ProcSet آرایه است
                pruned[NameObject(category)] = entries
                continue
            keep = used.get(category, set()) | _IMPLICIT_NAMES.get(category, set())
            pruned[NameObject(category)] = DictionaryObject(
                {NameObject(name): entries.raw_get(name) for name in entries if name in keep})
        return pruned

    def _walk(self, streams, resources, used):
        for stream in streams:
            for category, name in self._names(stream):
                names = used.setdefault(category, set())
                if name in names:
                    continue
                names.add(name)
                entries = _resolve(resources.get(category))
                if entries is not None and name in entries:
                    self._visit(category, entries[name], resources, used)

    def _names(self, stream):
        from pypdf.generic import ContentStream, NameObject

        for operands, operator in ContentStream(stream, self.pdf).operations:
            if operator == b"INLINE IMAGE":
                settings_dict = operands["settings"]
                for key in ("/CS", "/ColorSpace"):
                    if isinstance(settings_dict.get(key), NameObject):
                        yield "/ColorSpace", settings_dict[key]
                continue
            category = _NAME_OPERATORS.get(operator)
            if category is None or not operands:
                continue
            # در scn و BDC و DP نام، آخرین عملوند است
            name = operands[-1] if operator in (b"scn", b"SCN", b"BDC", b"DP") else operands[0]
            if isinstance(name, NameObject):
                yield category, name

    def _visit(self, category, entry, resources, used):
        """مدخلی که خودش محتوا یا ارجاع به محتوا دارد هم هرس می‌شود."""
        entry = _resolve(entry)
        if category == "/XObject":
            for key in _PRIVATE_KEYS:
                entry.pop(key, None)
            if entry.get("/Subtype") == "/Form":
                self._child(entry, [entry], resources, used)
        elif category == "/Pattern":
            if entry.get("/PatternType") == 1:
                self._child(entry, [entry], resources, used)
            elif "/ExtGState" in entry:
                self._visit("/ExtGState", entry["/ExtGState"], resources, used)
        elif category == "/Font":
            if entry.get("/Subtype") == "/Type3":
                glyphs = entry["/CharProcs"]
                self._child(entry, [glyphs[name] for name in glyphs], resources, used)
        elif category == "/ExtGState":
            mask = _resolve(entry.get("/SMask"))
            if hasattr(mask, "keys") and "/G" in mask:
                self._child(mask["/G"], [mask["/G"]], resources, used)
            if "/Font" in entry:
                self._visit("/Font", entry["/Font"][0], resources, used)

    def _child(self, holder, streams, parent_resources, parent_used):
        from pypdf.generic import NameObject

        own = _resolve(holder.get("/Resources"))
        if own is None:  # بدون Resources خودش، از والد ارث می‌برد
            self._walk(streams, parent_resources, parent_used)
        elif id(holder) not in self.done:
            self.done.add(id(holder))
            holder[NameObject("/Resources")] = self.prune(own, streams)


def _strip_page(page, pruner):
    """صفحه‌ی خوانده‌شده را (فقط در حافظه) به حداقلِ لازم برای نمایش می‌رساند."""
    from pypdf.generic import NameObject

    for key in list(page.keys()):
        if key not in _PAGE_KEYS:
            del page[key]
    resources = _resolve(page.get("/Resources"))
    if resources is not None:
        contents = page.get_contents()
        page[NameObject("/Resources")] = pruner.prune(resources, [] if contents is None else [contents])


def build_pdf_preview(path):
    from pypdf import PdfReader, PdfWriter

    try:
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            try:
                unlocked = reader.decrypt("")
            except Exception:
                unlocked = 0
            if not unlocked:
                raise PreviewError("encrypted pdf")
        total = len(reader.pages)
        if total < 1:
            raise PreviewError("empty pdf")
        count = pdf_page_count(total)
        writer = PdfWriter()  # نوشتن روی نویسنده‌ی خالی: فراداده و پیوست‌های فایل اصلی کپی نمی‌شود
        pruner = _ResourcePruner(reader)
        for index in range(count):
            page = reader.pages[index]
            _strip_page(page, pruner)  # اگر هرس شکست بخورد، پیش‌نمایش ساخته نمی‌شود (نه نسخه‌ی کامل)
            writer.add_page(page)
        buffer = io.BytesIO()
        writer.write(buffer)
    except PreviewError:
        raise
    except Exception as exc:
        raise PreviewError("pdf preview failed") from exc
    return _checked(Preview(buffer.getvalue(), "application/pdf", count, total))


# ---------- EPUB ----------


def _epub_paragraphs(path):
    """(عنوان، زبان، بندها) از فایل اصلی به ترتیب spine؛ بدون هیچ تصویر، استایل یا اسکریپتی."""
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
                raise PreviewError("invalid epub")
            package = fromstring(_read_member(archive, opf_path, budget))
            title = next(
                (el.text.strip() for el in package.iter()
                 if _local(el.tag) == "title" and el.text and el.text.strip()), "")
            language = next(
                (el.text.strip() for el in package.iter()
                 if _local(el.tag) == "language" and el.text and el.text.strip()), "")
            manifest = {
                el.get("id"): (el.get("href"), el.get("media-type"))
                for el in package.iter() if _local(el.tag) == "item"
            }
            spine = [el.get("idref") for el in package.iter() if _local(el.tag) == "itemref"]
            base = posixpath.dirname(opf_path)

            paragraphs = []
            for idref in spine:
                href, media_type = manifest.get(idref, (None, None))
                if not href or media_type not in TEXT_MEDIA_TYPES:
                    continue
                member = posixpath.normpath(posixpath.join(base, unquote(href.split("#")[0])))
                if member.startswith("..") or member not in names:
                    continue
                collector = _TextCollector()
                collector.feed(_read_member(archive, member, budget).decode("utf-8-sig", errors="replace"))
                for line in "".join(collector.parts).replace("\x00", "").split("\n"):
                    line = " ".join(line.split())
                    if line:
                        paragraphs.append(line)
            return title[:200], language, paragraphs
    except PreviewError:
        raise
    except (
        # LookupError: مدخل ناموجود در zip (KeyError) و encoding ناشناخته در XML
        zipfile.BadZipFile, LookupError, ParseError, ValueError, OSError, RuntimeError, ExtractionError,
        zlib.error, EOFError, NotImplementedError,
    ) as exc:
        raise PreviewError("epub preview failed") from exc


def _select_paragraphs(paragraphs):
    total = sum(len(p) for p in paragraphs)
    budget = min(_setting("PREVIEW_EPUB_MAX_CHARS", 6000), max(1, total // 5))
    selected, used = [], 0
    for paragraph in paragraphs:
        if used >= budget:
            break
        remaining = budget - used
        if len(paragraph) > remaining:
            cut = paragraph[:remaining]
            if " " in cut:
                cut = cut.rsplit(" ", 1)[0]
            paragraph = cut.strip()
            if not paragraph:
                break
        selected.append(paragraph)
        used += len(paragraph)
    if not selected:
        raise PreviewError("no text in epub")
    return selected


def _xml(value):
    return escape(_ILLEGAL_XML.sub("", value))


def _is_rtl(text):
    letters = sum(1 for ch in text if ch.isalpha())
    arabic = sum(1 for ch in text if "\u0590" <= ch <= "\u08ff")
    return letters > 0 and arabic / letters > 0.3


def _epub_bytes(title, language, paragraphs):
    language = language if _LANGUAGE.match(language or "") else "und"
    rtl = _is_rtl(" ".join(paragraphs))
    direction = ' dir="rtl"' if rtl else ""
    body = "".join(f"<p>{_xml(p)}</p>" for p in paragraphs)
    heading = f"<h1>{_xml(title)}</h1>" if title else ""
    xhtml = (
        '<?xml version="1.0" encoding="utf-8"?>'
        f'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{language}" lang="{language}"{direction}>'
        f"<head><title>{_xml(title) or 'preview'}</title></head><body{direction}>{heading}{body}</body></html>"
    )
    nav = (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
        '<head><title>nav</title></head><body><nav epub:type="toc"><ol>'
        '<li><a href="preview.xhtml">preview</a></li></ol></nav></body></html>'
    )
    container = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
        '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
        "</rootfiles></container>"
    )
    opf = (
        '<?xml version="1.0" encoding="utf-8"?>'
        f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="{language}">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f'<dc:identifier id="id">urn:uuid:{uuid.uuid4()}</dc:identifier>'
        f"<dc:title>{_xml(title) or 'preview'}</dc:title><dc:language>{language}</dc:language>"
        f'<meta property="dcterms:modified">{EPUB_MODIFIED}</meta></metadata>'
        '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
        '<item id="c1" href="preview.xhtml" media-type="application/xhtml+xml"/></manifest>'
        '<spine><itemref idref="c1"/></spine></package>'
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        info = zipfile.ZipInfo("mimetype")
        info.compress_type = zipfile.ZIP_STORED  # EPUB: اولین ورودی و بدون فشرده‌سازی
        archive.writestr(info, "application/epub+zip")
        archive.writestr("META-INF/container.xml", container, zipfile.ZIP_DEFLATED)
        archive.writestr("OEBPS/content.opf", opf, zipfile.ZIP_DEFLATED)
        archive.writestr("OEBPS/nav.xhtml", nav, zipfile.ZIP_DEFLATED)
        archive.writestr("OEBPS/preview.xhtml", xhtml, zipfile.ZIP_DEFLATED)
    return buffer.getvalue()


def build_epub_preview(path):
    title, language, paragraphs = _epub_paragraphs(path)
    selected = _select_paragraphs(paragraphs)
    return _checked(Preview(_epub_bytes(title, language, selected), "application/epub+zip"))


def build_preview(path, file_type):
    if file_type == "pdf":
        return build_pdf_preview(path)
    if file_type == "epub":
        return build_epub_preview(path)
    raise PreviewError("unsupported type")
