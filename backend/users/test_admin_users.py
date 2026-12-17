from unittest.mock import patch

from rest_framework.test import APIClient, APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from library.models import ActivityLog
from users.admin_views import active_admin_count
from users.models import User

PASSWORD = "Str0ng-Pass-123"


def jwt_client(user):
    """کلاینت با توکن واقعی؛ نقش و وضعیت کاربر در هر درخواست از دیتابیس خوانده می‌شود."""
    client = APIClient()
    refresh = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {refresh.access_token}")
    return client, refresh


class UserAdminTestBase(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user("u_admin", "u_admin@example.com", PASSWORD, role="admin")
        self.admin2 = User.objects.create_user("u_admin2", "u_admin2@example.com", PASSWORD, role="admin")
        self.librarian = User.objects.create_user("u_lib", "u_lib@example.com", PASSWORD, role="librarian")
        self.reader = User.objects.create_user("u_reader", "u_reader@example.com", PASSWORD, role="user")
        self.root = User.objects.create_superuser("u_root", "u_root@example.com", PASSWORD)
        self.client.force_authenticate(self.admin)

    def post(self, data):
        return self.client.post("/api/users/", data, format="json")

    def patch(self, pk, data):
        return self.client.patch(f"/api/users/{pk}/", data, format="json")

    def body(self, **overrides):
        data = {"username": "newbie", "email": "newbie@example.com", "password": PASSWORD, "role": "librarian"}
        data.update(overrides)
        return data


class UserListTests(UserAdminTestBase):
    def test_list_shape_and_hidden_fields(self):
        response = self.client.get("/api/users/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 5)
        self.assertEqual(response.data["page_size"], 10)
        item = response.data["results"][0]
        self.assertEqual(
            set(item), {"id", "username", "email", "role", "is_active", "date_joined", "last_login", "scope_restricted"})
        self.assertNotIn("password", item)

    def test_list_is_newest_first_with_stable_order(self):
        ids = [item["id"] for item in self.client.get("/api/users/").data["results"]]
        self.assertEqual(ids, sorted(ids, reverse=True))

    def test_superuser_is_shown_as_admin(self):
        roles = {i["username"]: i["role"] for i in self.client.get("/api/users/").data["results"]}
        self.assertEqual(roles["u_root"], "admin")

    def test_filters(self):
        names = lambda query: {i["username"] for i in self.client.get("/api/users/", query).data["results"]}
        self.assertEqual(names({"role": "admin"}), {"u_admin", "u_admin2", "u_root"})
        self.assertEqual(names({"role": "librarian"}), {"u_lib"})
        self.assertEqual(names({"role": "user"}), {"u_reader"})
        self.assertEqual(names({"search": "reader"}), {"u_reader"})
        self.assertEqual(names({"search": "U_LIB@EXAMPLE"}), {"u_lib"})
        User.objects.filter(pk=self.reader.pk).update(is_active=False)
        self.assertEqual(names({"is_active": "false"}), {"u_reader"})
        self.assertNotIn("u_reader", names({"is_active": "true"}))

    def test_invalid_filter_values_are_rejected(self):
        for key, value in [("role", "boss"), ("is_active", "maybe")]:
            with self.subTest(key):
                response = self.client.get("/api/users/", {key: value})
                self.assertEqual(response.status_code, 400)
                self.assertIn(key, response.data["errors"])


class UserCreateTests(UserAdminTestBase):
    def test_admin_creates_librarian(self):
        response = self.post(self.body())
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["role"], "librarian")
        self.assertTrue(response.data["is_active"])
        self.assertNotIn("password", response.data)
        user = User.objects.get(username="newbie")
        self.assertTrue(user.check_password(PASSWORD))
        self.assertNotEqual(user.password, PASSWORD)          # رمز هش‌شده ذخیره می‌شود

    def test_role_defaults_to_user(self):
        data = self.body()
        del data["role"]
        self.assertEqual(self.post(data).data["role"], "user")

    def test_admin_cannot_be_created_from_this_route(self):
        response = self.post(self.body(role="admin"))
        self.assertEqual(response.status_code, 400)
        self.assertIn("role", response.data["errors"])
        self.assertFalse(User.objects.filter(username="newbie").exists())

    def test_validation_errors_are_under_their_keys(self):
        self.assertIn("username", self.post(self.body(username="ab")).data["errors"])
        self.assertIn("username", self.post(self.body(username="u_lib")).data["errors"])
        self.assertIn("email", self.post(self.body(email="u_lib@example.com")).data["errors"])
        self.assertIn("email", self.post(self.body(email="not-an-email")).data["errors"])
        weak = self.post(self.body(username="mohammad", password="mohammad1234"))
        self.assertIn("password", weak.data["errors"])
        self.assertEqual(self.post({}).status_code, 400)

    def test_create_is_logged_without_secrets(self):
        self.post(self.body())
        self.post(self.body(username="mohammad", email="m@example.com", password="mohammad1234"))
        success = ActivityLog.objects.get(action="user.create", result="success")
        self.assertEqual(success.actor, self.admin)
        failure = ActivityLog.objects.get(action="user.create", result="failure")
        self.assertIn("password", failure.note)               # فقط نام فیلد
        for log in ActivityLog.objects.all():
            self.assertNotIn("mohammad1234", log.note)
            self.assertNotIn(PASSWORD, log.note)


class UserUpdateTests(UserAdminTestBase):
    def test_change_role_and_log(self):
        response = self.patch(self.reader.pk, {"role": "librarian"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["role"], "librarian")
        self.reader.refresh_from_db()
        self.assertEqual(self.reader.role, "librarian")
        log = ActivityLog.objects.get(action="user.change_role", result="success")
        self.assertEqual(log.target_id, str(self.reader.pk))
        self.assertIn("user", log.note)
        self.assertIn("librarian", log.note)

    def test_new_role_applies_on_the_very_next_request(self):
        client, _ = jwt_client(self.librarian)
        self.assertEqual(client.post("/api/resources/", {"title": "الف"}, format="json").status_code, 201)
        self.patch(self.librarian.pk, {"role": "user"})
        self.assertEqual(client.post("/api/resources/", {"title": "ب"}, format="json").status_code, 403)
        self.patch(self.librarian.pk, {"role": "librarian"})
        self.assertEqual(client.post("/api/resources/", {"title": "ج"}, format="json").status_code, 201)

    def test_role_change_revokes_refresh_tokens(self):
        _, refresh = jwt_client(self.librarian)
        self.patch(self.librarian.pk, {"role": "user"})
        response = APIClient().post("/api/auth/refresh/", {"refresh": str(refresh)}, format="json")
        self.assertEqual(response.status_code, 401)

    def test_deactivate_blocks_access_and_refresh_then_activate_restores(self):
        client, refresh = jwt_client(self.reader)
        self.assertEqual(client.get("/api/auth/me/").status_code, 200)
        response = self.patch(self.reader.pk, {"is_active": False})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.data["is_active"])
        self.assertEqual(client.get("/api/auth/me/").status_code, 401)
        self.assertEqual(
            APIClient().post("/api/auth/refresh/", {"refresh": str(refresh)}, format="json").status_code, 401)
        self.assertTrue(ActivityLog.objects.filter(action="user.deactivate", result="success").exists())

        self.patch(self.reader.pk, {"is_active": True})
        self.assertTrue(ActivityLog.objects.filter(action="user.activate", result="success").exists())
        fresh_client, _ = jwt_client(self.reader)
        self.assertEqual(fresh_client.get("/api/auth/me/").status_code, 200)
        # refreshهای قبلی همچنان باطل می‌مانند
        self.assertEqual(
            APIClient().post("/api/auth/refresh/", {"refresh": str(refresh)}, format="json").status_code, 401)

    def test_unchanged_values_are_a_noop_without_log(self):
        response = self.patch(self.reader.pk, {"role": "user", "is_active": True})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(ActivityLog.objects.count(), 0)

    def test_empty_body_and_invalid_values_are_rejected(self):
        self.assertEqual(self.patch(self.reader.pk, {}).status_code, 400)
        self.assertIn("non_field_errors", self.patch(self.reader.pk, {}).data["errors"])
        self.assertIn("role", self.patch(self.reader.pk, {"role": "boss"}).data["errors"])
        self.assertIn("is_active", self.patch(self.reader.pk, {"is_active": "maybe"}).data["errors"])

    def test_promotion_to_admin_is_not_possible(self):
        response = self.patch(self.reader.pk, {"role": "admin"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("role", response.data["errors"])
        self.reader.refresh_from_db()
        self.assertEqual(self.reader.role, "user")

    def test_admin_can_be_demoted_by_another_admin(self):
        response = self.patch(self.admin2.pk, {"role": "librarian"})
        self.assertEqual(response.status_code, 200)
        self.admin2.refresh_from_db()
        self.assertEqual(self.admin2.role, "librarian")

    def test_admin_cannot_change_own_role_or_active_flag(self):
        for data in ({"role": "librarian"}, {"is_active": False}, {"role": "user", "is_active": False}):
            with self.subTest(data=data):
                response = self.patch(self.admin.pk, data)
                self.assertEqual(response.status_code, 400)
                self.assertIn("non_field_errors", response.data["errors"])
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.role, "admin")
        self.assertTrue(self.admin.is_active)

    def test_superuser_cannot_be_changed(self):
        for data in ({"role": "user"}, {"is_active": False}):
            with self.subTest(data=data):
                response = self.patch(self.root.pk, data)
                self.assertEqual(response.status_code, 400)
                self.assertIn("non_field_errors", response.data["errors"])
        self.root.refresh_from_db()
        self.assertTrue(self.root.is_active)

    def test_last_admin_guard_returns_409_and_changes_nothing(self):
        with patch("users.admin_views.active_admin_count", return_value=0):
            response = self.patch(self.admin2.pk, {"role": "user"})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "last_admin")
        self.admin2.refresh_from_db()
        self.assertEqual(self.admin2.role, "admin")
        self.assertTrue(
            ActivityLog.objects.filter(action="user.change_role", result="failure").exists())

    def test_active_admin_count_helper(self):
        self.assertEqual(active_admin_count(), 3)             # admin، admin2، root
        self.assertEqual(active_admin_count(exclude_pk=self.admin2.pk), 2)
        User.objects.filter(pk__in=[self.admin2.pk, self.root.pk]).update(is_active=False)
        self.assertEqual(active_admin_count(exclude_pk=self.admin.pk), 0)

    def test_failed_attempts_are_logged_without_values(self):
        self.patch(self.admin.pk, {"role": "librarian"})
        self.patch(self.reader.pk, {"role": "admin"})
        failures = ActivityLog.objects.filter(action="user.change_role", result="failure")
        self.assertEqual(failures.count(), 2)
        for log in failures:
            self.assertNotIn("librarian", log.note)

    def test_unknown_user_is_404(self):
        self.assertEqual(self.patch(999999, {"role": "user"}).status_code, 404)
        self.assertEqual(self.patch("abc", {"role": "user"}).status_code, 404)


class UserAdminPermissionTests(UserAdminTestBase):
    def test_only_admin_is_allowed(self):
        endpoints = [
            ("get", "/api/users/", None),
            ("post", "/api/users/", self.body()),
            ("patch", f"/api/users/{self.reader.pk}/", {"role": "librarian"}),
        ]
        for user, expected in [(None, 401), (self.librarian, 403), (self.reader, 403)]:
            self.client.force_authenticate(user)
            for method, url, data in endpoints:
                with self.subTest(user=getattr(user, "username", "guest"), url=url, method=method):
                    response = getattr(self.client, method)(url, data, format="json")
                    self.assertEqual(response.status_code, expected)
        self.assertFalse(User.objects.filter(username="newbie").exists())
        self.reader.refresh_from_db()
        self.assertEqual(self.reader.role, "user")

    def test_put_and_delete_are_not_allowed(self):
        url = f"/api/users/{self.reader.pk}/"
        self.assertEqual(self.client.put(url, {}, format="json").status_code, 405)
        self.assertEqual(self.client.delete(url).status_code, 405)
