from rest_framework.test import APITestCase
from .models import User
from rest_framework_simplejwt.tokens import RefreshToken

class AuthTests(APITestCase):
    def setUp(self):
        User.objects.create_user("ali", "ali@example.com", "Str0ng-Pass-123")

    def test_register_cannot_set_role(self):
        r = self.client.post("/api/auth/register/", {
            "username": "new", "email": "n@example.com",
            "password": "Str0ng-Pass-123", "role": "admin"})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(User.objects.get(username="new").role, "user")

    def test_login_wrong_password(self):
        r = self.client.post("/api/auth/login/", {"username": "ali", "password": "bad"})
        self.assertEqual(r.status_code, 400)
        self.assertIn("non_field_errors", r.data["errors"])

    def test_login_and_me(self):
        r = self.client.post("/api/auth/login/", {"username": "ali", "password": "Str0ng-Pass-123"})
        self.assertEqual(r.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 200)

    def test_me_requires_auth(self):
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 401)

    def test_register_short_username(self):
        r = self.client.post("/api/auth/register/", {
            "username": "ab", "email": "a@example.com",
            "password": "Str0ng-Pass-123"})
        self.assertEqual(r.status_code, 400)
        self.assertIn("username", r.data["errors"])

    def test_superuser_role_is_admin_in_me(self):
        root = User.objects.create_superuser("root", "root@example.com", "Str0ng-Pass-123")
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(root).access_token}")
        r = self.client.get("/api/auth/me/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["role"], "admin")

    def test_superuser_role_is_admin_in_login(self):
        from django.core.cache import cache
        cache.clear()   # محدودیت ۵ ورود در دقیقه با تست‌های دیگر قاطی نشود
        User.objects.create_superuser("root2", "root2@example.com", "Str0ng-Pass-123")
        r = self.client.post(
            "/api/auth/login/", {"username": "root2", "password": "Str0ng-Pass-123"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["user"]["role"], "admin")

    def test_register_response_has_only_contract_fields(self):
        r = self.client.post("/api/auth/register/", {
            "username": "newuser", "email": "newuser@example.com",
            "password": "Str0ng-Pass-123"})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(set(r.data), {"id", "username", "email", "role"})

    def test_me_still_returns_subscriptions(self):
        ali = User.objects.get(username="ali")
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(ali).access_token}")
        r = self.client.get("/api/auth/me/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("subscriptions", r.data)

    def test_regular_user_role_is_unchanged_in_me(self):
        ali = User.objects.get(username="ali")
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(ali).access_token}")
        self.assertEqual(self.client.get("/api/auth/me/").data["role"], "user")