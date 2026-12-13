from datetime import datetime, timezone as dt_timezone

from rest_framework.test import APITestCase

from users.models import User

from .models import ActivityLog

URL = "/api/activity/"


def make_log(actor, action, result="success", target_type="resource", target_id="1",
             note="", created_at=None):
    log = ActivityLog.objects.create(
        actor=actor, action=action, target_type=target_type,
        target_id=str(target_id), result=result, note=note)
    if created_at is not None:
        # created_at خودکار است؛ برای تست بازه‌ها مستقیم عوضش می‌کنیم.
        ActivityLog.objects.filter(pk=log.pk).update(created_at=created_at)
        log.refresh_from_db()
    return log


def at(day, hour=10, minute=0):
    return datetime(2026, 12, day, hour, minute, tzinfo=dt_timezone.utc)


class ActivityLogTestBase(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            "a_admin", "a_admin@example.com", "Str0ng-Pass-123", role="admin")
        self.librarian = User.objects.create_user(
            "a_lib", "a_lib@example.com", "Str0ng-Pass-123", role="librarian")
        self.reader = User.objects.create_user(
            "a_reader", "a_reader@example.com", "Str0ng-Pass-123", role="user")
        self.l1 = make_log(self.admin, "resource.publish", target_id="r1", created_at=at(7))
        self.l2 = make_log(
            self.admin, "resource.archive", result="failure", target_id="r2", created_at=at(8))
        self.l3 = make_log(
            self.librarian, "resource.publish", result="failure", target_id="r3", created_at=at(9))
        self.l4 = make_log(
            self.admin, "user.change_role", target_type="user", target_id="5",
            note="user → librarian", created_at=at(9, 23, 30))
        self.l5 = make_log(
            None, "subscription.renew", target_type="subscription", target_id="9",
            created_at=at(10, 0, 30))
        self.client.force_authenticate(self.admin)

    def ids(self, query=None):
        response = self.client.get(URL, query or {})
        self.assertEqual(response.status_code, 200, response.data)
        return {item["id"] for item in response.data["results"]}


class ActivityLogListTests(ActivityLogTestBase):
    def test_shape_and_newest_first(self):
        response = self.client.get(URL)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 5)
        self.assertEqual(response.data["page_size"], 10)
        order = [item["id"] for item in response.data["results"]]
        self.assertEqual(order, [self.l5.id, self.l4.id, self.l3.id, self.l2.id, self.l1.id])
        newest, oldest = response.data["results"][0], response.data["results"][-1]
        self.assertEqual(
            set(newest),
            {"id", "created_at", "actor", "action", "target_type", "target_id", "result", "note"})
        self.assertIsNone(newest["actor"])
        self.assertEqual(oldest["actor"], {"id": self.admin.pk, "username": "a_admin"})

    def test_equal_times_are_ordered_by_id_descending(self):
        ActivityLog.objects.update(created_at=at(9))
        response = self.client.get(URL)
        order = [item["id"] for item in response.data["results"]]
        self.assertEqual(order, sorted(order, reverse=True))

    def test_pagination(self):
        for _ in range(12):
            make_log(self.admin, "resource.publish")
        response = self.client.get(URL)
        self.assertEqual(response.data["count"], 17)
        self.assertEqual(response.data["total_pages"], 2)
        self.assertEqual(len(response.data["results"]), 10)
        second = self.client.get(URL, {"page": 2})
        self.assertEqual(len(second.data["results"]), 7)


class ActivityLogFilterTests(ActivityLogTestBase):
    def test_actor_action_result_and_target_filters(self):
        self.assertEqual(self.ids({"actor": self.admin.pk}), {self.l1.id, self.l2.id, self.l4.id})
        self.assertEqual(self.ids({"action": "resource.publish"}), {self.l1.id, self.l3.id})
        self.assertEqual(
            self.ids({"action": "resource."}), {self.l1.id, self.l2.id, self.l3.id})
        self.assertEqual(self.ids({"action": "user."}), {self.l4.id})
        self.assertEqual(self.ids({"result": "failure"}), {self.l2.id, self.l3.id})
        self.assertEqual(self.ids({"target_type": "user"}), {self.l4.id})
        self.assertEqual(self.ids({"target_id": "9"}), {self.l5.id})
        self.assertEqual(
            self.ids({"actor": self.admin.pk, "result": "failure"}), {self.l2.id})

    def test_actor_filter_accepts_any_user_id(self):
        big = User.objects.create_user(
            "a_big", "a_big@example.com", "Str0ng-Pass-123", role="user", pk=2000000001)
        log = make_log(big, "resource.publish", target_id="r6", created_at=at(11))
        self.assertEqual(self.ids({"actor": big.pk}), {log.id})
        self.assertEqual(self.ids({"actor": str(big.pk)}), {log.id})

    def test_date_range_is_inclusive_and_whole_day_for_to(self):
        self.assertEqual(self.ids({"from": "2026-12-09"}), {self.l3.id, self.l4.id, self.l5.id})
        self.assertEqual(
            self.ids({"to": "2026-12-09"}), {self.l1.id, self.l2.id, self.l3.id, self.l4.id})
        self.assertEqual(
            self.ids({"from": "2026-12-09", "to": "2026-12-09"}), {self.l3.id, self.l4.id})

    def test_datetime_bounds_are_inclusive(self):
        self.assertEqual(
            self.ids({"from": "2026-12-09T10:00:00Z"}), {self.l3.id, self.l4.id, self.l5.id})
        self.assertEqual(
            self.ids({"to": "2026-12-09T10:00:00Z"}), {self.l1.id, self.l2.id, self.l3.id})
        self.assertEqual(
            self.ids({"from": "2026-12-09T10:00:01Z"}), {self.l4.id, self.l5.id})

    def test_reverse_range_is_rejected_under_to(self):
        for query in (
            {"from": "2026-12-10", "to": "2026-12-09"},
            {"from": "2026-12-09T11:00:00Z", "to": "2026-12-09T10:00:00Z"},
        ):
            with self.subTest(query=query):
                response = self.client.get(URL, query)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn("to", response.data["errors"])
        self.assertEqual(self.client.get(URL, {"from": "2026-12-10", "to": "2026-12-10"}).status_code, 200)

    def test_invalid_values_are_rejected_under_their_key(self):
        cases = [
            ("actor", "abc"), ("actor", "1" * 20),
            ("actor", "9223372036854775808"), ("action", "Bad Action!"),
            ("result", "maybe"), ("from", "yesterday"), ("to", "2026-13-45"),
            ("from", "2026-12-09T25:00:00Z"), ("target_type", "x" * 51),
            ("target_id", "x" * 65),
        ]
        for key, value in cases:
            with self.subTest(key=key, value=value):
                response = self.client.get(URL, {key: value})
                self.assertEqual(response.status_code, 400)
                self.assertIn(key, response.data["errors"])


class ActivityLogPermissionTests(ActivityLogTestBase):
    def test_guest_gets_401_and_non_admin_gets_403(self):
        for user, expected in [(None, 401), (self.librarian, 403), (self.reader, 403)]:
            self.client.force_authenticate(user)
            with self.subTest(user=getattr(user, "username", "guest")):
                self.assertEqual(self.client.get(URL).status_code, expected)

    def test_endpoint_is_read_only(self):
        for method in ("post", "put", "patch", "delete"):
            with self.subTest(method=method):
                self.assertEqual(getattr(self.client, method)(URL, {}, format="json").status_code, 405)
        self.assertEqual(self.client.get(f"{URL}{self.l1.id}/").status_code, 404)
        self.assertEqual(ActivityLog.objects.count(), 5)


class ActivityLogSecretsTests(ActivityLogTestBase):
    def test_secrets_never_appear_in_the_log_api(self):
        # دو شکست واقعی ثبت می‌شود: رمز شبیه نام کاربری و عملیات نامعتبر مجوز
        self.client.post("/api/users/", {
            "username": "mohammad", "email": "m@example.com",
            "password": "mohammad1234", "role": "user"}, format="json")
        self.client.post("/api/grants/", {
            "user_id": self.reader.pk,
            "resource_id": "00000000-0000-0000-0000-000000000000",
            "operation": "TOPSECRET-OP"}, format="json")
        response = self.client.get(URL, {"page_size": 50})
        body = response.content.decode()
        self.assertIn("user.create", body)            # شکست واقعاً ثبت شده است
        self.assertIn("grant.create", body)
        for secret in ("mohammad1234", "TOPSECRET-OP", "pbkdf2", "Str0ng-Pass-123"):
            self.assertNotIn(secret, body)
