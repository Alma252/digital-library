from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image
from rest_framework.test import APITransactionTestCase

from .models import Resource


class ResourceCoverTests(APITransactionTestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        settings = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root)
        settings.enable()
        self.addCleanup(settings.disable)
        User = get_user_model()
        self.admin = User.objects.create_user(username="cover-admin", email="admin@example.com", role="admin")
        self.reader = User.objects.create_user(username="cover-reader", email="reader@example.com")
        self.book = Resource.objects.create(title="کتاب", status="published", access_policy="public")
        self.url = reverse("resource-cover", args=[self.book.pk])

    def upload(self, color="red", fake=False):
        content = BytesIO()
        Image.new("RGB", (36, 54), color).save(content, format="PNG")
        file = SimpleUploadedFile("cover.png", b"not an image" if fake else content.getvalue())
        return self.client.put(self.url, {"cover": file}, format="multipart")

    def test_guest_sees_cover_on_public_book_list_search_and_detail(self):
        self.client.force_authenticate(self.admin)
        uploaded = self.upload()
        self.assertEqual(uploaded.status_code, 200, uploaded.data)
        self.client.force_authenticate(None)
        image_url = uploaded.data["cover_image"]
        response = self.client.get(image_url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/webp")
        with Image.open(BytesIO(b"".join(response.streaming_content))) as image:
            self.assertEqual(image.size, (36, 54))
        for query in ({}, {"search": "کتاب"}):
            results = self.client.get(reverse("resource-list"), query).data["results"]
            self.assertEqual(results[0]["cover_image"], image_url)
        detail = self.client.get(reverse("resource-detail", args=[self.book.pk]))
        self.assertEqual(detail.data["cover_image"], image_url)

    def test_write_permissions_and_hidden_cover(self):
        self.assertEqual(self.upload().status_code, 401)
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.upload().status_code, 403)
        self.client.force_authenticate(self.admin)
        Resource.objects.filter(pk=self.book.pk).update(status="draft")
        self.assertEqual(self.upload().status_code, 200)
        self.assertEqual(self.client.get(self.url).status_code, 200)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_invalid_upload_keeps_cover_and_replacement_removes_old_file(self):
        self.client.force_authenticate(self.admin)
        first = self.upload()
        self.book.refresh_from_db()
        old = self.root / self.book.cover_image
        self.assertEqual(self.upload(fake=True).status_code, 400)
        too_large = SimpleUploadedFile("cover.png", b"x" * (5 * 1024 * 1024 + 1))
        self.assertEqual(self.client.put(self.url, {"cover": too_large}, format="multipart").status_code, 413)
        self.assertTrue(old.is_file())
        second = self.upload(color="blue")
        self.assertEqual(second.status_code, 200, second.data)
        self.assertNotEqual(first.data["cover_image"], second.data["cover_image"])
        self.assertFalse(old.exists())
        self.book.refresh_from_db()
        self.assertTrue((self.root / self.book.cover_image).is_file())

    def test_purge_removes_cover_after_deleting_soft_deleted_resource(self):
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.upload().status_code, 200)
        self.book.refresh_from_db()
        path = self.root / self.book.cover_image
        Resource.objects.filter(pk=self.book.pk).update(is_deleted=True)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        response = self.client.delete(
            reverse("resource-purge", args=[self.book.pk]), {"confirm_title": self.book.title}, format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["removed_files"], 1)
        self.assertFalse(path.exists())
