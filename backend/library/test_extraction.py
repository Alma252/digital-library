import hashlib
import io
import tempfile
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.contrib.postgres.search import SearchQuery
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from users.models import User

from .extraction import (
    ExtractionError, claim_next_version, extract_text, finish_version, run_pending_extractions,
)
from .models import ActivityLog, FileText, FileVersion, Resource, ResourceFile

STATUS = FileVersion.ExtractionStatus

CONTAINER = (
    '<?xml version="1.0"?><container version="1.0" '
    'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
    '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
    "</rootfiles></container>"
)


def opf(manifest, spine):
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier>'
        f"<dc:title>t</dc:title></metadata><manifest>{manifest}</manifest><spine>{spine}</spine></package>"
    )


def xhtml(body):
    return (
        '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head>'
        "<title>HIDDEN-TITLE</title><style>.x{color:red}</style></head><body>"
        f"{body}<script>HIDDEN-SCRIPT</script></body></html>"
    )


def build_epub(chapters, order=None):
    order = list(range(len(chapters))) if order is None else order
    manifest = "".join(
        f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>'
        for i in range(len(chapters))
    ) + '<item id="img" href="cover.png" media-type="image/png"/>'
    spine = "".join(f'<itemref idref="c{i}"/>' for i in order) + '<itemref idref="img"/>'
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip")
        archive.writestr("META-INF/container.xml", CONTAINER, zipfile.ZIP_DEFLATED)
        archive.writestr("OEBPS/content.opf", opf(manifest, spine), zipfile.ZIP_DEFLATED)
        for i, body in enumerate(chapters):
            archive.writestr(f"OEBPS/c{i}.xhtml", xhtml(body), zipfile.ZIP_DEFLATED)
        archive.writestr("OEBPS/cover.png", "PNGDATA-SHOULD-NOT-APPEAR", zipfile.ZIP_DEFLATED)
    return buffer.getvalue()


def build_pdf(text):
    """PDF حداقلی با متن ASCII (بدون پرانتز)؛ متن خالی یعنی «اسکن‌شده»."""
    stream = f"BT /F1 12 Tf 72 760 Td ({text}) Tj ET".encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
         b"/Resources << /Font << /F1 5 0 R >> >> >>"),
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objects) + 1)
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(out)


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", "Str0ng-Pass-123", role=role)


class StorageMixin:
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        override = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root)
        override.enable()
        self.addCleanup(override.disable)
        self.resource = Resource.objects.create(
            title="کتاب نمونه", status=Resource.Status.PUBLISHED, access_policy="public")

    def add_version(self, content, kind="pdf", resource=None, current=True, **fields):
        resource = resource or self.resource
        relative = Path("ab") / f"{uuid.uuid4().hex}.{kind}"
        target = self.root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        resource_file, _ = ResourceFile.objects.get_or_create(resource=resource, file_type=kind)
        return FileVersion.objects.create(
            file=resource_file, stored_path=relative.as_posix(), original_name=f"book.{kind}",
            size=len(content), sha256=hashlib.sha256(content + uuid.uuid4().bytes).hexdigest(),
            is_current=current, **fields)


class ExtractTextTests(StorageMixin, TestCase):
    def path(self, content, kind):
        target = self.root / f"{uuid.uuid4().hex}.{kind}"
        target.write_bytes(content)
        return target

    def test_pdf_text_is_extracted(self):
        text = extract_text(self.path(build_pdf("Hello extraction world sample"), "pdf"), "pdf")
        self.assertIn("Hello extraction world sample", " ".join(text.split()))

    def test_pdf_without_text_returns_empty_text(self):
        self.assertEqual(extract_text(self.path(build_pdf(""), "pdf"), "pdf").strip(), "")

    def test_garbage_files_raise_extraction_error(self):
        with self.assertRaises(ExtractionError):
            extract_text(self.path(b"not a pdf at all", "pdf"), "pdf")
        with self.assertRaises(ExtractionError):
            extract_text(self.path(b"not a zip", "epub"), "epub")

    def test_epub_follows_spine_order_and_skips_hidden_parts(self):
        data = build_epub(["<p>اول</p>", "<p>دوم</p>"], order=[1, 0])
        text = extract_text(self.path(data, "epub"), "epub")
        self.assertLess(text.index("دوم"), text.index("اول"))
        for hidden in ("HIDDEN-TITLE", "HIDDEN-SCRIPT", "color:red", "PNGDATA"):
            self.assertNotIn(hidden, text)

    def test_epub_persian_text_is_not_altered(self):
        text = extract_text(self.path(build_epub(["<p>كتاب علي</p>"]), "epub"), "epub")
        self.assertIn("كتاب علي", text)

    def test_epub_without_package_structure_raises(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("hello.txt", "x")
        with self.assertRaises(ExtractionError):
            extract_text(self.path(buffer.getvalue(), "epub"), "epub")

    def test_epub_href_cannot_leave_the_archive(self):
        manifest = '<item id="a" href="../../outside.xhtml" media-type="application/xhtml+xml"/>'
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip")
            archive.writestr("META-INF/container.xml", CONTAINER)
            archive.writestr("OEBPS/content.opf", opf(manifest, '<itemref idref="a"/>'))
        self.assertEqual(extract_text(self.path(buffer.getvalue(), "epub"), "epub").strip(), "")

    def test_nul_characters_are_removed(self):
        with patch("library.extraction._extract_pdf", return_value="abc\x00def"):
            self.assertEqual(extract_text(self.path(b"x", "pdf"), "pdf"), "abcdef")

    @override_settings(EXTRACTION_MAX_CHARS=10)
    def test_text_over_the_limit_is_rejected(self):
        data = build_epub(["<p>" + "الف " * 20 + "</p>"])
        with self.assertRaises(ExtractionError):
            extract_text(self.path(data, "epub"), "epub")


class PipelineTests(StorageMixin, TestCase):
    def test_pdf_is_extracted_indexed_and_logged_without_content(self):
        version = self.add_version(build_pdf("Hello extraction world sample document"))
        self.assertEqual(run_pending_extractions(), {"done": 1})
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.DONE)
        self.assertEqual(version.extraction_error, "")
        self.assertIsNotNone(version.extracted_at)
        file_text = version.extracted
        self.assertIn("Hello extraction world", file_text.text)
        self.assertEqual(file_text.char_count, len(file_text.text))
        query = SearchQuery("'extraction':*", search_type="raw", config="simple")
        self.assertTrue(FileText.objects.filter(search_vector=query).exists())
        log = ActivityLog.objects.get(action="file.extract")
        self.assertEqual(log.result, "success")
        self.assertIsNone(log.actor)
        self.assertEqual(log.target_id, str(version.file_id))
        self.assertNotIn("Hello", log.note)

    def test_persian_text_keeps_original_and_gets_normalized_copy(self):
        version = self.add_version(
            build_epub(["<p>كتاب علي درباره تاريخ معاصر ايران است</p>"]), kind="epub")
        run_pending_extractions()
        file_text = FileText.objects.get(version=version)
        self.assertIn("كتاب علي", file_text.text)
        self.assertIn("کتاب علی", file_text.normalized_text)

    def test_scanned_pdf_becomes_no_text_not_failed(self):
        version = self.add_version(build_pdf(""))
        self.assertEqual(run_pending_extractions(), {"no_text": 1})
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.NO_TEXT)
        self.assertEqual(version.extraction_error, "")
        self.assertIsNotNone(version.extracted_at)
        self.assertFalse(FileText.objects.exists())
        self.assertEqual(ActivityLog.objects.get(action="file.extract").result, "success")

    def test_corrupt_file_fails_without_text_and_is_logged_as_failure(self):
        version = self.add_version(b"not a pdf at all")
        self.assertEqual(run_pending_extractions(), {"failed": 1})
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.FAILED)
        self.assertTrue(version.extraction_error)
        self.assertIsNone(version.extracted_at)
        self.assertFalse(FileText.objects.exists())
        self.assertEqual(ActivityLog.objects.get(action="file.extract").result, "failure")

    def test_missing_file_and_path_traversal_fail_with_a_safe_message(self):
        missing = self.add_version(build_pdf("Missing file sample text here"))
        (self.root / missing.stored_path).unlink()
        evil = self.add_version(build_pdf("Traversal sample text for the file"))
        FileVersion.objects.filter(pk=evil.pk).update(stored_path="../../etc/passwd")
        self.assertEqual(run_pending_extractions(), {"failed": 2})
        for version in (missing, evil):
            version.refresh_from_db()
            self.assertEqual(version.extraction_status, STATUS.FAILED)
            self.assertEqual(version.extraction_error, "فایل روی سرور پیدا نشد.")

    def test_encrypted_pdf_fails_with_a_clear_message(self):
        from pypdf import PdfWriter

        try:
            writer = PdfWriter()
            writer.add_blank_page(width=200, height=200)
            writer.encrypt("secret")
            buffer = io.BytesIO()
            writer.write(buffer)
        except Exception:
            self.skipTest("encryption is not available in this environment")
        version = self.add_version(buffer.getvalue())
        run_pending_extractions()
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.FAILED)
        self.assertIn("رمز", version.extraction_error)

    @override_settings(EXTRACTION_MAX_CHARS=10)
    def test_text_over_the_limit_fails(self):
        version = self.add_version(build_pdf("This sample text is longer than ten characters"))
        run_pending_extractions()
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.FAILED)
        self.assertFalse(FileText.objects.exists())

    def test_only_current_versions_of_live_resources_are_processed(self):
        old = self.add_version(build_pdf("Old version text for the file"), current=False)
        new = self.add_version(build_pdf("New version text for the file"))
        deleted = Resource.objects.create(title="حذف", is_deleted=True)
        gone = self.add_version(build_pdf("Deleted resource file text here"), resource=deleted)
        self.assertEqual(run_pending_extractions(), {"done": 1})
        for version, expected in [(old, STATUS.PENDING), (new, STATUS.DONE), (gone, STATUS.PENDING)]:
            version.refresh_from_db()
            self.assertEqual(version.extraction_status, expected)

    @override_settings(EXTRACTION_STALE_MINUTES=30)
    def test_stale_processing_is_reclaimed_but_fresh_processing_is_not(self):
        version = self.add_version(
            build_pdf("Fresh processing file text here"),
            extraction_status=STATUS.PROCESSING, extraction_started_at=timezone.now())
        self.assertEqual(run_pending_extractions(), {})
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.PROCESSING)
        FileVersion.objects.filter(pk=version.pk).update(
            extraction_started_at=timezone.now() - timedelta(minutes=31))
        self.assertEqual(run_pending_extractions(), {"done": 1})

    def test_requeue_during_processing_discards_the_old_result(self):
        version = self.add_version(build_pdf("Sample text that will be discarded"))
        claimed = claim_next_version()
        FileVersion.objects.filter(pk=claimed.pk).update(
            extraction_status=STATUS.PENDING, extraction_started_at=None)
        self.assertIsNone(finish_version(claimed, STATUS.DONE, "x" * 50, ""))
        self.assertFalse(FileText.objects.exists())
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.PENDING)

    def test_rerun_keeps_one_text_and_a_failed_rerun_removes_it(self):
        version = self.add_version(build_pdf("First extraction of this sample"))
        run_pending_extractions()
        FileVersion.objects.filter(pk=version.pk).update(extraction_status=STATUS.PENDING)
        run_pending_extractions()
        self.assertEqual(FileText.objects.filter(version=version).count(), 1)
        (self.root / version.stored_path).write_bytes(b"corrupted")
        FileVersion.objects.filter(pk=version.pk).update(extraction_status=STATUS.PENDING)
        run_pending_extractions()
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.FAILED)
        self.assertFalse(FileText.objects.filter(version=version).exists())

    def test_command_processes_the_queue_and_validates_limit(self):
        version = self.add_version(build_pdf("Command run sample text here"))
        call_command("process_extractions", limit=5, stdout=io.StringIO())
        version.refresh_from_db()
        self.assertEqual(version.extraction_status, STATUS.DONE)
        with self.assertRaises(CommandError):
            call_command("process_extractions", limit=0, stdout=io.StringIO())


class ExtractEndpointTests(StorageMixin, APITestCase):
    def setUp(self):
        super().setUp()
        self.admin = make_user("e_admin", "admin")
        self.librarian = make_user("e_lib", "librarian")
        self.reader = make_user("e_reader", "user")
        self.version = self.add_version(build_pdf("Endpoint sample text for the file"))
        run_pending_extractions()
        self.version.refresh_from_db()
        self.file_id = self.version.file_id
        self.url = f"/api/resources/{self.resource.pk}/files/{self.file_id}/extract/"
        self.client.force_authenticate(self.librarian)

    def status_of(self):
        self.version.refresh_from_db()
        return self.version.extraction_status

    def test_librarian_and_admin_requeue_the_file(self):
        for user in (self.librarian, self.admin):
            with self.subTest(user=user.username):
                FileVersion.objects.filter(pk=self.version.pk).update(
                    extraction_status=STATUS.FAILED, extraction_error="خطا")
                self.client.force_authenticate(user)
                response = self.client.post(self.url)
                self.assertEqual(response.status_code, 202)
                self.assertEqual(response.data, {"id": self.file_id, "extraction_status": "pending"})
                self.version.refresh_from_db()
                self.assertEqual(self.version.extraction_status, STATUS.PENDING)
                self.assertEqual(self.version.extraction_error, "")
                self.assertIsNone(self.version.extracted_at)
        log = ActivityLog.objects.filter(action="file.extract", actor=self.librarian).first()
        self.assertEqual(log.result, "success")

    def test_requeue_of_a_pending_file_is_harmless(self):
        self.assertEqual(self.client.post(self.url).status_code, 202)
        self.assertEqual(self.client.post(self.url).status_code, 202)

    def test_guest_gets_401_and_regular_user_gets_403(self):
        for user, expected in [(None, 401), (self.reader, 403)]:
            self.client.force_authenticate(user)
            self.assertEqual(self.client.post(self.url).status_code, expected)
        self.assertEqual(self.status_of(), STATUS.DONE)

    def test_file_that_is_being_processed_conflicts(self):
        FileVersion.objects.filter(pk=self.version.pk).update(
            extraction_status=STATUS.PROCESSING, extraction_started_at=timezone.now())
        response = self.client.post(self.url)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "already_processing")
        self.assertEqual(self.status_of(), STATUS.PROCESSING)
        self.assertTrue(ActivityLog.objects.filter(
            action="file.extract", actor=self.librarian, result="failure").exists())

    def test_stale_processing_can_be_requeued(self):
        FileVersion.objects.filter(pk=self.version.pk).update(
            extraction_status=STATUS.PROCESSING,
            extraction_started_at=timezone.now() - timedelta(hours=2))
        self.assertEqual(self.client.post(self.url).status_code, 202)
        self.assertEqual(self.status_of(), STATUS.PENDING)

    def test_unknown_deleted_foreign_or_old_files_are_404(self):
        other_resource = Resource.objects.create(title="دیگر")
        other_version = self.add_version(
            build_pdf("Another resource sample text"), resource=other_resource)
        cases = [
            f"/api/resources/{self.resource.pk}/files/999999/extract/",
            f"/api/resources/{self.resource.pk}/files/{other_version.file_id}/extract/",
            f"/api/resources/{uuid.uuid4()}/files/{self.file_id}/extract/",
        ]
        for url in cases:
            with self.subTest(url=url):
                self.assertEqual(self.client.post(url).status_code, 404)
        FileVersion.objects.filter(pk=self.version.pk).update(is_current=False)
        self.assertEqual(self.client.post(self.url).status_code, 404)
        FileVersion.objects.filter(pk=self.version.pk).update(is_current=True)
        Resource.objects.filter(pk=self.resource.pk).update(is_deleted=True)
        self.assertEqual(self.client.post(self.url).status_code, 404)

    def test_only_post_is_allowed(self):
        self.assertEqual(self.client.get(self.url).status_code, 405)


class DetailFieldsTests(StorageMixin, APITestCase):
    def test_extraction_fields_in_resource_detail(self):
        version = self.add_version(build_pdf("Detail sample text for the file"))
        FileVersion.objects.filter(pk=version.pk).update(
            extraction_status=STATUS.FAILED, extraction_error="خطای نمونه")
        url = f"/api/resources/{self.resource.pk}/"

        guest_file = self.client.get(url).data["files"][0]
        self.assertEqual(guest_file["extraction_status"], "failed")
        self.assertIsNone(guest_file["extraction_error"])
        self.assertIsNone(guest_file["extracted_at"])
        self.assertEqual(guest_file["processing_status"], "ready")

        client = APIClient()
        client.force_authenticate(make_user("d_lib", "librarian"))
        staff_file = client.get(url).data["files"][0]
        self.assertEqual(staff_file["extraction_error"], "خطای نمونه")

        FileVersion.objects.filter(pk=version.pk).update(
            extraction_status=STATUS.DONE, extraction_error="", extracted_at=timezone.now())
        self.assertIsNone(self.client.get(url).data["files"][0]["extracted_at"])
        self.assertIsNotNone(client.get(url).data["files"][0]["extracted_at"])


class ConcurrentExtractionTests(StorageMixin, APITransactionTestCase):
    def test_two_workers_process_each_version_exactly_once(self):
        other = Resource.objects.create(
            title="دوم", status=Resource.Status.PUBLISHED, access_policy="public")
        self.add_version(build_pdf("Concurrent sample text number one here"))
        self.add_version(build_pdf("Concurrent sample text number two here"), resource=other)

        def worker(_):
            try:
                return run_pending_extractions(limit=5)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(worker, range(2)))
        self.assertEqual(sum(result.get("done", 0) for result in results), 2)
        self.assertEqual(FileText.objects.count(), 2)
