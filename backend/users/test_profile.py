from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .models import User


class ProfileTests(APITestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        settings = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root)
        settings.enable()
        self.addCleanup(settings.disable)
        self.user = User.objects.create_user("profile-user", "profile@example.com", "Str0ng-Pass-123")
        self.other = User.objects.create_user("profile-other", "other@example.com", "Str0ng-Pass-123")

    def auth(self, user):
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")

    def image(self, name="avatar.png", content=None):
        if content is None:
            buffer = BytesIO()
            Image.new("RGB", (20, 20), "blue").save(buffer, format="PNG")
            content = buffer.getvalue()
        return SimpleUploadedFile(name, content)

    def test_guest_cannot_read_or_change_profile(self):
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 401)
        self.assertEqual(self.client.patch("/api/auth/me/", {"display_name": "آلما"}, format="json").status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me/avatar/").status_code, 401)

    def test_me_includes_empty_profile_and_patch_ignores_username(self):
        self.auth(self.user)
        before = self.client.get("/api/auth/me/")
        self.assertEqual(before.data["display_name"], "")
        self.assertFalse(before.data["has_avatar"])
        self.assertIn("subscriptions", before.data)
        patched = self.client.patch(
            "/api/auth/me/",
            {"display_name": "  آلما  ", "username": "hacked", "role": "admin"},
            format="json",
        )
        self.assertEqual(patched.status_code, 200)
        self.assertEqual(patched.data["display_name"], "آلما")
        self.assertEqual(patched.data["username"], "profile-user")
        self.assertEqual(patched.data["role"], "user")
        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "profile-user")
        self.assertEqual(self.user.role, "user")

    def test_display_name_too_long_is_rejected(self):
        self.auth(self.user)
        response = self.client.patch("/api/auth/me/", {"display_name": "ا" * 51}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("display_name", response.data["errors"])

    def test_avatar_upload_is_private_and_replace_delete_work(self):
        self.auth(self.user)
        uploaded = self.client.put("/api/auth/me/avatar/", {"avatar": self.image()}, format="multipart")
        self.assertEqual(uploaded.status_code, 200, uploaded.data)
        self.assertTrue(uploaded.data["has_avatar"])
        image = self.client.get("/api/auth/me/avatar/")
        self.assertEqual(image.status_code, 200)
        self.assertEqual(image["Content-Type"], "image/webp")
        self.assertEqual(image["Cache-Control"], "private, no-store")
        self.auth(self.other)
        self.assertEqual(self.client.get("/api/auth/me/avatar/").status_code, 404)
        self.auth(self.user)
        self.assertEqual(self.client.delete("/api/auth/me/avatar/").status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me/avatar/").status_code, 404)
        self.assertEqual(self.client.delete("/api/auth/me/avatar/").status_code, 204)

    def test_invalid_and_oversized_avatar(self):
        self.auth(self.user)
        bad = self.client.put(
            "/api/auth/me/avatar/", {"avatar": self.image(content=b"not-an-image")}, format="multipart",
        )
        self.assertEqual(bad.status_code, 400)
        self.assertIn("avatar", bad.data["errors"])
        huge = self.client.put(
            "/api/auth/me/avatar/",
            {"avatar": self.image(content=b"x" * (2 * 1024 * 1024 + 1))},
            format="multipart",
        )
        self.assertEqual(huge.status_code, 413)
        self.assertEqual(huge.data["code"], "file_too_large")
        self.assertEqual(huge.data["max_size_bytes"], 2 * 1024 * 1024)
