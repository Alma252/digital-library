import io
import tempfile
import zipfile
import zlib
from pathlib import Path

from django.contrib.auth.models import AnonymousUser
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from django.utils import timezone
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject,
)
from rest_framework.test import APIClient

from .access import AccessContext
from .extraction import extract_text
from .models import AccessGrant, Category, LibrarianScope, Plan, Resource, UsageEvent
from .previews import PreviewError, build_epub_preview, build_pdf_preview, pdf_page_count
from .test_delivery import DeliveryBase, make_user
from .test_extraction import build_epub

P = Resource.AccessPolicy
S = Resource.Status


def build_pdf_pages(texts):
    """PDF حداقلی با یک صفحه برای هر متن (فقط ASCII و بدون پرانتز)."""
    count = len(texts)
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(count))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {count} >>".encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for i, text in enumerate(texts):
        stream = f"BT /F1 12 Tf 72 760 Td ({text}) Tj ET".encode("ascii")
        objects.append(
            (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {5 + 2 * i} 0 R "
             "/Resources << /Font << /F1 3 0 R >> >> >>").encode())
        objects.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objects) + 1) + b"0000000000 65535 f \n"
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(out)


def build_linked_pdf(texts, target):
    """مثل build_pdf_pages، با یک لینک داخلی در صفحه‌ی ۱ به صفحه‌ی target (مثل فهرست مطالب)."""
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(build_pdf_pages(texts))))
    link = DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Link"),
        NameObject("/Rect"): ArrayObject([NumberObject(n) for n in (72, 700, 200, 720)]),
        NameObject("/Dest"): ArrayObject(
            [writer.pages[target - 1].indirect_reference, NameObject("/Fit")]),
    })
    writer.pages[0][NameObject("/Annots")] = ArrayObject([writer._add_object(link)])
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def _stream(writer, data, **entries):
    stream = DecodedStreamObject()
    stream.set_data(data.encode("ascii"))
    for key, value in entries.items():
        stream[NameObject(f"/{key}")] = value
    return writer._add_object(stream)


def _form(writer, data, resources=None):
    entries = {
        "Type": NameObject("/XObject"), "Subtype": NameObject("/Form"),
        "BBox": ArrayObject([NumberObject(n) for n in (0, 0, 200, 200)]),
    }
    if resources is not None:
        entries["Resources"] = resources
    return _stream(writer, data, **entries)


def build_shared_resources_pdf(inherited=False):
    """۱۰ صفحه با یک Resources مشترک؛ صفحه‌ی n فقط /Xn را رسم می‌کند.

    صفحه‌ی ۱ علاوه بر آن: یک فرم با Resources مشترک که فرم دیگری را صدا می‌زند، و فرمی
    بدون Resources که از صفحه ارث می‌برد. نام‌های /B و /AA عمداً شبیه کلیدهای صفحه‌اند.
    """
    writer = PdfWriter()
    for _ in range(10):
        writer.add_blank_page(width=200, height=200)
    xobjects = DictionaryObject()
    shared = writer._add_object(DictionaryObject({NameObject("/XObject"): xobjects}))
    for number in range(1, 11):
        xobjects[NameObject(f"/X{number}")] = _form(writer, f"% FORMMARK{number:02d}")
    # «%» در PDF توضیح تا آخر سطر است؛ دستور باید در سطر بعد باشد
    xobjects[NameObject("/B")] = _form(writer, "% NESTEDMARK\n/AA Do", resources=shared)
    xobjects[NameObject("/AA")] = _form(writer, "% DEEPMARK")
    xobjects[NameObject("/Inherit")] = _form(writer, "% INHERITMARK\n/X11 Do")
    xobjects[NameObject("/X11")] = _form(writer, "% FROMPARENTMARK")
    for number, page in enumerate(writer.pages, start=1):
        content = f"/X{number} Do" + (" /B Do /Inherit Do" if number == 1 else "")
        page[NameObject("/Contents")] = _stream(writer, content)
        page[NameObject("/Resources")] = shared
        page[NameObject("/PieceInfo")] = writer._add_object(_stream(writer, "PIECEMARK"))
    if inherited:  # Resources روی گره‌ی /Pages و نه روی خود صفحه‌ها
        writer.root_object["/Pages"].get_object()[NameObject("/Resources")] = shared
        for page in writer.pages:
            del page[NameObject("/Resources")]
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def build_unknown_encoding_epub():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(
            "META-INF/container.xml", '<?xml version="1.0" encoding="no-such-encoding"?><container/>')
    return buffer.getvalue()


def build_corrupt_deflate_epub():
    """zip با فهرست سالم که داده‌ی فشرده‌ی یکی از فصل‌هایش خراب است."""
    data = bytearray(build_epub(["<p>" + ("word " * 200) + "</p>"]))
    with zipfile.ZipFile(io.BytesIO(bytes(data))) as archive:
        info = archive.getinfo("OEBPS/c0.xhtml")
    header = info.header_offset
    name_length = int.from_bytes(data[header + 26:header + 28], "little")
    extra_length = int.from_bytes(data[header + 28:header + 30], "little")
    start = header + 30 + name_length + extra_length
    # خرابی از ابتدای جریان: نوع بلوک نامعتبر است و حتماً zlib.error می‌دهد، نه خطای CRC
    data[start:start + info.compress_size // 2] = b"\xff" * (info.compress_size // 2)
    return bytes(data)


def pdf_texts(content):
    reader = PdfReader(io.BytesIO(content))
    return [" ".join((page.extract_text() or "").split()) for page in reader.pages]


def marks(count):
    return [f"PAGEMARK{n:02d}" for n in range(1, count + 1)]


class PageCountTests(SimpleTestCase):
    def test_twenty_percent_with_a_floor_of_one_and_a_cap_of_five(self):
        expected = {1: 1, 2: 1, 4: 1, 5: 1, 9: 1, 10: 2, 20: 4, 24: 4, 25: 5, 100: 5, 1000: 5}
        for total, pages in expected.items():
            with self.subTest(total=total):
                self.assertEqual(pdf_page_count(total), pages)


class BuilderTests(SimpleTestCase):
    def write(self, content, suffix):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / f"file.{suffix}"
        path.write_bytes(content)
        return path

    def test_pdf_preview_has_only_the_first_pages(self):
        preview = build_pdf_preview(self.write(build_pdf_pages(marks(20)), "pdf"))
        self.assertEqual(
            (preview.pages, preview.total_pages, preview.content_type), (4, 20, "application/pdf"))
        self.assertEqual(pdf_texts(preview.content), marks(4))
        self.assertNotIn(b"PAGEMARK05", preview.content)

    def test_pdf_preview_of_a_short_document(self):
        preview = build_pdf_preview(self.write(build_pdf_pages(marks(3)), "pdf"))
        self.assertEqual((preview.pages, preview.total_pages), (1, 3))
        self.assertEqual(pdf_texts(preview.content), marks(1))

    def test_internal_link_does_not_leak_the_target_page(self):
        source = build_linked_pdf(marks(10), target=10)
        self.assertIn(b"/Link", source)
        preview = build_pdf_preview(self.write(source, "pdf"))
        self.assertEqual(pdf_texts(preview.content), marks(2))
        self.assertNotIn(b"PAGEMARK10", preview.content)

    def test_pdf_preview_has_no_annotations(self):
        preview = build_pdf_preview(self.write(build_linked_pdf(marks(10), target=2), "pdf"))
        self.assertNotIn(b"/Annots", preview.content)
        self.assertNotIn(b"/Link", preview.content)

    def test_shared_resources_do_not_leak_other_pages(self):
        for inherited in (False, True):
            with self.subTest(inherited=inherited):
                source = build_shared_resources_pdf(inherited)
                self.assertIn(b"FORMMARK10", source)
                content = build_pdf_preview(self.write(source, "pdf")).content
                for kept in (b"FORMMARK01", b"FORMMARK02", b"NESTEDMARK", b"DEEPMARK",
                             b"INHERITMARK", b"FROMPARENTMARK"):
                    self.assertIn(kept, content)
                for number in range(3, 11):
                    self.assertNotIn(f"FORMMARK{number:02d}".encode(), content)
                self.assertNotIn(b"PIECEMARK", content)
                first, second = PdfReader(io.BytesIO(content)).pages
                xobjects = first["/Resources"]["/XObject"]
                # «/AA» را فقط فرم «/B» (با منابع خودش) صدا می‌زند، پس در منابع همان فرم می‌ماند
                self.assertEqual(set(xobjects), {"/X1", "/B", "/Inherit", "/X11"})
                self.assertEqual(set(xobjects["/B"]["/Resources"]["/XObject"]), {"/AA"})
                self.assertEqual(set(second["/Resources"]["/XObject"]), {"/X2"})

    def test_garbage_and_encrypted_pdfs_are_rejected(self):
        with self.assertRaises(PreviewError):
            build_pdf_preview(self.write(b"not a pdf", "pdf"))
        try:
            writer = PdfWriter()
            writer.add_blank_page(width=200, height=200)
            writer.encrypt("secret")
            buffer = io.BytesIO()
            writer.write(buffer)
        except Exception:
            return
        with self.assertRaises(PreviewError):
            build_pdf_preview(self.write(buffer.getvalue(), "pdf"))

    @override_settings(PREVIEW_MAX_BYTES=50)
    def test_result_over_the_size_cap_is_rejected(self):
        with self.assertRaises(PreviewError):
            build_pdf_preview(self.write(build_pdf_pages(marks(10)), "pdf"))

    def test_epub_preview_is_a_small_valid_text_only_epub(self):
        paragraphs = [f"<p>PARAGRAPH{n:03d} " + "word " * 40 + "</p>" for n in range(60)]
        source = build_epub(["".join(paragraphs[:30]), "".join(paragraphs[30:])])
        preview = build_epub_preview(self.write(source, "epub"))
        self.assertEqual(preview.content_type, "application/epub+zip")
        self.assertIsNone(preview.pages)
        with zipfile.ZipFile(io.BytesIO(preview.content)) as archive:
            first = archive.infolist()[0]
            self.assertEqual(first.filename, "mimetype")
            self.assertEqual(first.compress_type, zipfile.ZIP_STORED)
            self.assertEqual(archive.read("mimetype"), b"application/epub+zip")
            self.assertEqual(set(archive.namelist()), {
                "mimetype", "META-INF/container.xml", "OEBPS/content.opf",
                "OEBPS/nav.xhtml", "OEBPS/preview.xhtml"})
            page = archive.read("OEBPS/preview.xhtml").decode()
        for forbidden in ("<script", "HIDDEN", "<img", "<style"):
            self.assertNotIn(forbidden, page)
        self.assertEqual(page.count("PARAGRAPH"), 12)           # ⌊(۶۰×۲۱۲) ÷ ۵⌋ = ۲۵۴۴ نویسه = ۱۲ بند
        self.assertIn("PARAGRAPH000", page)
        self.assertNotIn("PARAGRAPH012", page)
        self.assertNotIn("PARAGRAPH030", page)
        text = extract_text(self.write(preview.content, "epub"), "epub")   # با خواننده‌ی خودمان هم باز می‌شود
        self.assertIn("PARAGRAPH000", text)

    def test_persian_text_is_kept_and_marked_right_to_left(self):
        source = build_epub(["<p>كتاب علي درباره تاريخ معاصر ايران است و بخش‌های بسیار دیگری دارد</p>" * 6])
        preview = build_epub_preview(self.write(source, "epub"))
        with zipfile.ZipFile(io.BytesIO(preview.content)) as archive:
            page = archive.read("OEBPS/preview.xhtml").decode()
        self.assertIn('dir="rtl"', page)
        self.assertIn("كتاب علي", page)

    def test_epub_without_text_or_broken_is_rejected(self):
        with self.assertRaises(PreviewError):
            build_epub_preview(self.write(build_epub(["<p></p>"]), "epub"))
        with self.assertRaises(PreviewError):
            build_epub_preview(self.write(b"not a zip", "epub"))


class PreviewBase(DeliveryBase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.addCleanup(cache.clear)

    def pdf_resource(self, pages=20, **kwargs):
        resource = self.make_resource(**kwargs)
        self.add_file(resource, content=build_pdf_pages(marks(pages)))
        return resource

    def preview(self, resource, user=None, expect=200, **query):
        response = self.fetch(resource, "preview", user, query)
        self.assertEqual(response.status_code, expect, getattr(response, "data", None))
        return response


class PreviewResponseTests(PreviewBase):
    def test_guest_gets_the_first_pages_of_a_public_pdf_with_headers(self):
        resource = self.pdf_resource()
        response = self.preview(resource)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertEqual(response["X-Preview-Pages"], "4")
        self.assertEqual(response["X-Preview-Total-Pages"], "20")
        self.assertEqual(response["Content-Length"], str(len(response.content)))
        self.assertEqual(response["Content-Disposition"], 'inline; filename="preview-book.pdf"')
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        self.assertEqual(pdf_texts(response.content), marks(4))

    def test_epub_preview_has_no_page_headers(self):
        resource = self.make_resource()
        source = build_epub(["<p>" + ("متن نمونه " * 30) + "</p>" for _ in range(20)])
        self.add_file(resource, content=source, kind="epub", name="book.epub")
        response = self.preview(resource)
        self.assertEqual(response["Content-Type"], "application/epub+zip")
        self.assertEqual(response["Content-Disposition"], 'inline; filename="preview-book.epub"')
        self.assertNotIn("X-Preview-Pages", response)
        self.assertTrue(zipfile.is_zipfile(io.BytesIO(response.content)))

    def test_persian_file_name_gets_filename_star(self):
        resource = self.make_resource()
        self.add_file(resource, content=build_pdf_pages(marks(10)), name="کتاب نمونه.pdf")
        header = self.preview(resource)["Content-Disposition"]
        self.assertTrue(header.startswith('inline; filename="'))
        self.assertIn("filename*=UTF-8''", header)

    def test_preview_creates_no_usage_events(self):
        resource = self.pdf_resource()
        self.preview(resource)
        self.preview(resource, self.reader)
        self.assertEqual(self.events().count(), 0)


class PreviewAccessTests(PreviewBase):
    def test_visibility_and_permission_matrix(self):
        resources = {
            policy: self.pdf_resource(10, title=f"منبع {policy}", policy=policy)
            for policy in (P.PUBLIC, P.REGISTERED, P.SUBSCRIPTION, P.RESTRICTED, P.CONFIDENTIAL)
        }
        expected = {                       # (مهمان، کاربر عادی بدون اشتراک و مجوز)
            P.PUBLIC: (200, 200), P.REGISTERED: (404, 200), P.SUBSCRIPTION: (404, 200),
            P.RESTRICTED: (404, 404), P.CONFIDENTIAL: (404, 404),
        }
        for policy, (guest_status, user_status) in expected.items():
            for label, user, wanted in (("guest", None, guest_status), ("user", self.reader, user_status)):
                with self.subTest(policy=policy, user=label):
                    self.preview(resources[policy], user, expect=wanted)
        for policy, resource in resources.items():
            for staff in (self.librarian, self.admin):
                with self.subTest(policy=policy, staff=staff.username):
                    self.preview(resource, staff)

    def test_subscription_policy_teases_a_preview_without_opening_the_file(self):
        resource = self.pdf_resource(10, policy=P.SUBSCRIPTION)
        self.preview(resource, self.reader)
        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 403)
        self.assertEqual(self.fetch(resource, "download", self.reader).status_code, 403)
        detail = self.client_for(self.reader).get(f"/api/resources/{resource.pk}/").data
        self.assertEqual(detail["permissions"], {"preview": True, "read": False, "download": False})
        self.assertEqual(detail["access_status"], "none")

    def test_public_resource_permissions_include_preview(self):
        resource = self.pdf_resource(10)
        detail = self.client_for(None).get(f"/api/resources/{resource.pk}/").data
        self.assertEqual(detail["permissions"], {"preview": True, "read": True, "download": True})
        self.assertEqual(detail["access_status"], "full")

    def test_preview_grant_opens_only_the_preview(self):
        resource = self.pdf_resource(10, policy=P.CONFIDENTIAL)
        self.preview(resource, self.reader, expect=404)
        grant = AccessGrant.objects.create(user=self.reader, resource=resource, operation="preview")
        self.preview(resource, self.reader)
        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 403)
        self.assertEqual(self.fetch(resource, "download", self.reader).status_code, 403)
        detail = self.client_for(self.reader).get(f"/api/resources/{resource.pk}/").data
        self.assertEqual(detail["permissions"], {"preview": True, "read": False, "download": False})
        self.assertEqual(detail["access_status"], "none")
        grant.revoked_at = timezone.now()
        grant.save()
        self.preview(resource, self.reader, expect=404)           # لغو از درخواست بعد اثر می‌کند

    def test_view_info_alone_gives_no_preview_and_read_implies_it(self):
        resource = self.pdf_resource(10, policy=P.CONFIDENTIAL)
        info = AccessGrant.objects.create(user=self.reader, resource=resource, operation="view_info")
        denied = self.preview(resource, self.reader, expect=403)
        self.assertEqual(denied.data["code"], "forbidden")
        self.assertEqual(
            self.client_for(self.reader).get(f"/api/resources/{resource.pk}/").data["permissions"],
            {"preview": False, "read": False, "download": False})
        info.delete()
        AccessGrant.objects.create(user=self.reader, resource=resource, operation="read")
        self.preview(resource, self.reader)

    def test_category_preview_grant(self):
        category = Category.objects.create(name="علوم")
        resource = self.pdf_resource(10, policy=P.RESTRICTED)
        resource.categories.add(category)
        AccessGrant.objects.create(user=self.reader, category=category, operation="preview")
        self.preview(resource, self.reader)

    def test_draft_and_deleted_resources(self):
        draft = self.pdf_resource(10, status=S.DRAFT)
        gone = self.pdf_resource(10, title="حذف‌شده", is_deleted=True)
        self.preview(draft, None, expect=404)
        self.preview(draft, self.reader, expect=404)
        self.preview(draft, self.librarian)
        for user in (None, self.reader, self.librarian, self.admin):
            self.preview(gone, user, expect=404)

    def test_scoped_librarian_manages_inside_and_is_a_regular_user_outside(self):
        inside = Category.objects.create(name="درون")
        scoped = make_user("p_scoped", "librarian")
        LibrarianScope.objects.create(user=scoped).categories.add(inside)
        managed = self.pdf_resource(10, title="مدیریت‌شدنی", status=S.DRAFT)
        managed.categories.add(inside)
        self.preview(managed, scoped)
        hidden = self.pdf_resource(10, title="بیرونی پیش‌نویس", status=S.DRAFT)
        self.preview(hidden, scoped, expect=404)
        teaser = self.pdf_resource(10, title="بیرونی اشتراک", policy=P.SUBSCRIPTION)
        self.preview(teaser, scoped)
        self.assertEqual(self.fetch(teaser, "read", scoped).status_code, 403)

    def test_access_context_unit_checks(self):
        resource = self.pdf_resource(10, policy=P.SUBSCRIPTION)
        fresh = Resource.objects.get(pk=resource.pk)
        op = AccessGrant.Operation
        self.assertTrue(AccessContext(self.reader).allows(fresh, op.PREVIEW))
        self.assertFalse(AccessContext(self.reader).allows(fresh, op.READ))
        self.assertFalse(AccessContext(AnonymousUser()).allows(fresh, op.PREVIEW))


class PreviewFileSelectionTests(PreviewBase):
    def test_file_param_rules_match_read(self):
        resource = self.pdf_resource(10)
        epub = self.add_file(
            resource, content=build_epub(["<p>" + ("متن " * 100) + "</p>"] * 5),
            kind="epub", name="book.epub")
        other = self.pdf_resource(10, title="دیگر")
        foreign = other.files.first()
        self.assertEqual(self.preview(resource)["Content-Type"], "application/pdf")
        self.assertEqual(
            self.preview(resource, file=epub.file_id)["Content-Type"], "application/epub+zip")
        for value in ("abc", "", "1.5", "-1"):
            with self.subTest(value=value):
                response = self.preview(resource, expect=400, file=value)
                self.assertIn("file", response.data["errors"])
        for value in (999999, foreign.pk):
            with self.subTest(value=value):
                self.preview(resource, expect=404, file=value)

    def test_file_param_is_checked_after_access(self):
        hidden = self.pdf_resource(10, policy=P.CONFIDENTIAL)
        self.preview(hidden, None, expect=404, file="abc")

    def test_resource_without_a_file_is_404(self):
        self.preview(self.make_resource("بی‌فایل"), expect=404)


class PreviewUnavailableTests(PreviewBase):
    def test_corrupt_file_gives_preview_unavailable_without_events(self):
        resource = self.make_resource()
        self.add_file(resource, content=b"not a pdf at all")
        response = self.preview(resource, expect=404)
        self.assertEqual(response.data["code"], "preview_unavailable")
        self.assertEqual(self.events().count(), 0)

    def test_corrupt_compressed_data_in_epub_is_preview_unavailable(self):
        content = build_corrupt_deflate_epub()
        with zipfile.ZipFile(io.BytesIO(content)) as archive, self.assertRaises(zlib.error):
            archive.read("OEBPS/c0.xhtml")      # پیش‌شرط: خطا واقعاً از zlib است
        resource = self.make_resource()
        self.add_file(resource, content=content, kind="epub", name="book.epub")
        response = self.preview(resource, expect=404)
        self.assertEqual(response.data["code"], "preview_unavailable")
        self.assertEqual(self.events().count(), 0)

    def test_unknown_xml_encoding_in_epub_is_preview_unavailable(self):
        resource = self.make_resource()
        self.add_file(resource, content=build_unknown_encoding_epub(), kind="epub", name="book.epub")
        self.assertEqual(self.preview(resource, expect=404).data["code"], "preview_unavailable")

    @override_settings(PREVIEW_MAX_BYTES=50)
    def test_oversized_preview_is_unavailable(self):
        resource = self.pdf_resource(10)
        self.assertEqual(self.preview(resource, expect=404).data["code"], "preview_unavailable")

    def test_missing_file_and_path_traversal_are_plain_404(self):
        resource = self.make_resource()
        version = self.add_file(resource, content=build_pdf_pages(marks(10)))
        (self.root / version.stored_path).unlink()
        self.assertEqual(self.preview(resource, expect=404).data["code"], "not_found")
        from .models import FileVersion

        FileVersion.objects.filter(pk=version.pk).update(stored_path="../../etc/passwd")
        self.assertEqual(self.preview(resource, expect=404).data["code"], "not_found")
        self.assertEqual(self.events().count(), 0)


class PreviewProtocolTests(PreviewBase):
    def test_only_get_is_allowed_and_bad_tokens_are_401(self):
        resource = self.pdf_resource(10)
        url = self.url(resource, "preview")
        client = APIClient()
        self.assertEqual(client.head(url).status_code, 405)
        for method in ("post", "put", "patch", "delete"):
            with self.subTest(method=method):
                self.assertEqual(getattr(client, method)(url, {}, format="json").status_code, 405)
        client.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        self.assertEqual(client.get(url).status_code, 401)


@override_settings(RESOURCE_PREVIEW_THROTTLE_RATE="2/min")
class PreviewThrottleTests(PreviewBase):
    def test_requests_over_the_limit_get_429(self):
        resource = self.pdf_resource(10)
        for _ in range(2):
            self.preview(resource)
        response = self.preview(resource, expect=429)
        self.assertEqual(response.data["code"], "throttled")
        self.assertIn("retry_after", response.data)
        self.assertEqual(self.fetch(resource, "read").status_code, 200)    # سهمیه‌ی پیش‌نمایش جداست

    def test_each_authenticated_user_has_a_separate_limit(self):
        resource = self.pdf_resource(10)
        for _ in range(2):
            self.preview(resource, self.reader)
        self.preview(resource, self.reader, expect=429)
        self.preview(resource, self.admin)
