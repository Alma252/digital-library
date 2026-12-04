import hashlib
import io
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import close_old_connections, connection, connections
from django.urls import reverse
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from .file_storage import store_uploaded_file
from .models import FileVersion, Resource, ResourceFile


PDF = b"%PDF-1.7\n%%EOF\n"


def epub_bytes():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr(
            "META-INF/container.xml",
            '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">'
            '<rootfiles><rootfile full-path="book.opf" '
            'media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        archive.writestr("book.opf", '<package xmlns="http://www.idpf.org/2007/opf"/>')
    return buffer.getvalue()


def upload(client, resource_id, name="book.pdf", content=PDF):
    return client.post(
        reverse("resource-file-upload", args=[resource_id]),
        {"file": SimpleUploadedFile(name, content)},
        format="multipart",
    )


class UploadStorageMixin:
    def setUp(self):
        super().setUp()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.storage = Path(directory.name)
        self.enterContext(self.settings(PRIVATE_FILE_STORAGE_ROOT=self.storage))
        self.librarian = get_user_model().objects.create_user(
            username="librarian", email="librarian@example.com", role="librarian"
        )
        self.resource = Resource.objects.create(title="Resource")
        self.client.force_authenticate(self.librarian)

    def stored_files(self):
        return {path for path in self.storage.rglob("*") if path.is_file()}


class ResourceUploadTests(UploadStorageMixin, APITestCase):
    def assert_upload_success(self, name, content, file_type):
        # Ensure the file and version IDs differ for the response check.
        existing_file = ResourceFile.objects.create(
            id=9_000_000, resource=self.resource, file_type=file_type
        )
        FileVersion.objects.create(
            file=existing_file,
            stored_path="previous",
            original_name="previous",
            size=1,
            sha256="0" * 64,
        )

        response = upload(self.client, self.resource.pk, name, content)
        self.assertEqual(response.status_code, 201, response.data)
        version = FileVersion.objects.get(is_current=True)
        self.assertNotEqual(version.pk, existing_file.pk)
        self.assertEqual(response.data, {
            "id": existing_file.pk,
            "original_name": name,
            "file_type": file_type,
            "size": len(content),
            "processing_status": "ready",
        })
        self.assertEqual(version.sha256, hashlib.sha256(content).hexdigest())
        self.assertEqual((self.storage / version.stored_path).read_bytes(), content)

    def test_pdf_upload(self):
        self.assert_upload_success("book.pdf", PDF, "pdf")

    def test_epub_upload(self):
        self.assert_upload_success("book.epub", epub_bytes(), "epub")

    def test_wrong_extension_is_rejected_without_storing_file(self):
        response = upload(self.client, self.resource.pk, "book.epub", PDF)
        self.assertEqual(response.status_code, 415)
        self.assertEqual(response.data["code"], "unsupported_file_type")
        self.assertFalse(self.stored_files())
        self.assertFalse(FileVersion.objects.exists())

    def test_oversize_upload_is_rejected_without_storing_file(self):
        with self.settings(MAX_RESOURCE_FILE_SIZE=len(PDF) - 1):
            response = upload(self.client, self.resource.pk)
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.data["code"], "file_too_large")
        self.assertEqual(response.data["max_size_bytes"], len(PDF) - 1)
        self.assertFalse(self.stored_files())
        self.assertFalse(FileVersion.objects.exists())

    def test_duplicate_on_another_resource_is_rejected_and_cleaned_up(self):
        original = upload(self.client, self.resource.pk)
        self.assertEqual(original.status_code, 201)
        original_files = self.stored_files()
        other = Resource.objects.create(title="Other")

        response = upload(self.client, other.pk, "renamed.pdf")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "duplicate_file")
        self.assertEqual(response.data["existing_resource_id"], str(self.resource.pk))
        self.assertEqual(self.stored_files(), original_files)
        self.assertFalse(ResourceFile.objects.filter(resource=other).exists())
        self.assertEqual(FileVersion.objects.count(), 1)

    def test_anonymous_upload_is_unauthorized(self):
        self.client.force_authenticate(None)
        response = upload(self.client, self.resource.pk)
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["code"], "unauthorized")

    def test_regular_user_upload_is_forbidden(self):
        user = get_user_model().objects.create_user(
            username="reader", email="reader@example.com"
        )
        self.client.force_authenticate(user)
        response = upload(self.client, self.resource.pk)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["code"], "forbidden")

    def test_deleted_resource_returns_not_found(self):
        self.resource.is_deleted = True
        self.resource.save(update_fields=["is_deleted"])
        response = upload(self.client, self.resource.pk)
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "not_found")
        self.assertFalse(self.stored_files())

    def test_missing_resource_returns_not_found(self):
        response = upload(self.client, uuid4())
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "not_found")

    def test_missing_file_returns_validation_error(self):
        response = self.client.post(
            reverse("resource-file-upload", args=[self.resource.pk]), {}, format="multipart"
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["code"], "validation_error")
        self.assertEqual(response.data["errors"]["file"], ["ارسال فایل الزامی است."])

    def test_replacement_retains_old_file_and_keeps_stable_file_id(self):
        first = upload(self.client, self.resource.pk)
        self.assertEqual(first.status_code, 201)
        previous = FileVersion.objects.get()
        new_content = b"%PDF-1.7\n% revised\n%%EOF\n"

        second = upload(self.client, self.resource.pk, "revised.pdf", new_content)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(second.data["id"], first.data["id"])
        previous.refresh_from_db()
        self.assertFalse(previous.is_current)
        self.assertEqual((self.storage / previous.stored_path).read_bytes(), PDF)
        current = FileVersion.objects.get(is_current=True)
        self.assertEqual((self.storage / current.stored_path).read_bytes(), new_content)
        self.assertEqual(self.stored_files(), {
            self.storage / previous.stored_path, self.storage / current.stored_path,
        })

        duplicate = upload(self.client, self.resource.pk)
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.data["existing_resource_id"], str(self.resource.pk))
        self.assertEqual(FileVersion.objects.count(), 2)


class ConcurrentResourceUploadTests(UploadStorageMixin, APITransactionTestCase):
    def test_same_content_uploaded_concurrently_is_only_saved_once(self):
        if connection.vendor != "postgresql":
            self.skipTest("PostgreSQL advisory lock required")

        other = Resource.objects.create(title="Other")
        barrier = Barrier(2)

        def store_and_wait(uploaded_file):
            stored = store_uploaded_file(uploaded_file)
            barrier.wait(timeout=10)
            return stored

        def request_upload(resource_id):
            close_old_connections()
            try:
                client = APIClient()
                client.force_authenticate(self.librarian)
                response = upload(client, resource_id)
                return response.status_code, response.data, resource_id
            finally:
                connections.close_all()

        with patch("library.upload_views.store_uploaded_file", side_effect=store_and_wait):
            with ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(request_upload, [self.resource.pk, other.pk]))

        success, duplicate = sorted(results, key=lambda result: result[0])
        self.assertEqual((success[0], duplicate[0]), (201, 409))
        self.assertEqual(duplicate[1]["existing_resource_id"], str(success[2]))
        self.assertEqual(FileVersion.objects.count(), 1)
        version = FileVersion.objects.get()
        self.assertEqual(self.stored_files(), {self.storage / version.stored_path})
