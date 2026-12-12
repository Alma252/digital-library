from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from django.contrib.auth.models import Group
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from users.models import User

from .models import AccessGrant, ActivityLog, Category, Resource


def make_confidential(title="محرمانه"):
    return Resource.objects.create(
        title=title,
        status=Resource.Status.PUBLISHED,
        access_policy=Resource.AccessPolicy.CONFIDENTIAL,
    )


class GrantTestBase(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            "g_admin", "g_admin@example.com", "Str0ng-Pass-123", role="admin")
        self.librarian = User.objects.create_user(
            "g_lib", "g_lib@example.com", "Str0ng-Pass-123", role="librarian")
        self.reader = User.objects.create_user(
            "g_reader", "g_reader@example.com", "Str0ng-Pass-123", role="user")
        self.category = Category.objects.create(name="تاریخ")
        self.resource = make_confidential()
        self.client.force_authenticate(self.admin)

    def body(self, **overrides):
        data = {
            "user_id": self.reader.pk,
            "resource_id": str(self.resource.pk),
            "operation": "read",
        }
        data.update(overrides)
        return data

    def post(self, data):
        return self.client.post("/api/grants/", data, format="json")

    def reader_client(self):
        client = APIClient()
        client.force_authenticate(self.reader)
        return client


class GrantCreateTests(GrantTestBase):
    def test_admin_creates_grant_for_user_and_resource(self):
        until = (timezone.now() + timedelta(days=30)).isoformat()
        response = self.post(self.body(valid_until=until))
        self.assertEqual(response.status_code, 201)
        data = response.data
        self.assertEqual(data["grantee"], {"type": "user", "id": self.reader.pk, "name": "g_reader"})
        self.assertEqual(
            data["target"], {"type": "resource", "id": str(self.resource.pk), "name": "محرمانه"})
        self.assertEqual(data["operation"], "read")
        self.assertEqual(data["state"], "active")
        self.assertIsNone(data["revoked_at"])
        self.assertEqual(data["granted_by"], {"id": self.admin.pk, "username": "g_admin"})
        self.assertEqual(AccessGrant.objects.count(), 1)

    def test_admin_creates_grant_for_group_and_category(self):
        group = Group.objects.create(name="پژوهشگران")
        response = self.post({
            "group_id": group.pk, "category_id": self.category.pk, "operation": "download"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["grantee"]["type"], "group")
        self.assertEqual(response.data["target"]["type"], "category")

    def test_grantee_and_target_must_be_exactly_one(self):
        group = Group.objects.create(name="گروه")
        cases = {
            "no grantee": {"resource_id": str(self.resource.pk), "operation": "read"},
            "both grantees": self.body(group_id=group.pk),
            "no target": {"user_id": self.reader.pk, "operation": "read"},
            "both targets": self.body(category_id=self.category.pk),
        }
        for name, data in cases.items():
            with self.subTest(name):
                response = self.post(data)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn("non_field_errors", response.data["errors"])
        self.assertEqual(AccessGrant.objects.count(), 0)

    def test_unknown_or_bad_ids_are_reported_under_their_key(self):
        self.assertIn("user_id", self.post(self.body(user_id=999999)).data["errors"])
        self.assertIn("user_id", self.post(self.body(user_id="abc")).data["errors"])
        self.assertIn("resource_id", self.post(
            self.body(resource_id="00000000-0000-0000-0000-000000000000")).data["errors"])
        self.assertIn("resource_id", self.post(self.body(resource_id="not-a-uuid")).data["errors"])
        self.assertIn("category_id", self.post({
            "user_id": self.reader.pk, "category_id": 999999, "operation": "read"}).data["errors"])

    def test_deleted_resource_cannot_be_a_target(self):
        self.resource.is_deleted = True
        self.resource.save()
        response = self.post(self.body())
        self.assertEqual(response.status_code, 400)
        self.assertIn("resource_id", response.data["errors"])

    def test_invalid_operation_is_rejected(self):
        response = self.post(self.body(operation="delete"))
        self.assertEqual(response.status_code, 400)
        self.assertIn("operation", response.data["errors"])

    def test_validity_window_rules(self):
        now = timezone.now()
        past = self.post(self.body(valid_until=(now - timedelta(days=1)).isoformat()))
        self.assertEqual(past.status_code, 400)
        self.assertIn("valid_until", past.data["errors"])
        backwards = self.post(self.body(
            valid_from=(now + timedelta(days=5)).isoformat(),
            valid_until=(now + timedelta(days=2)).isoformat()))
        self.assertEqual(backwards.status_code, 400)
        self.assertIn("valid_until", backwards.data["errors"])
        equal = (now + timedelta(days=3)).isoformat()
        self.assertEqual(self.post(self.body(valid_from=equal, valid_until=equal)).status_code, 400)
        self.assertEqual(AccessGrant.objects.count(), 0)

    def test_future_valid_from_creates_scheduled_grant(self):
        response = self.post(self.body(valid_from=(timezone.now() + timedelta(days=2)).isoformat()))
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["state"], "scheduled")

    def test_duplicate_unrevoked_grant_conflicts_with_grant_id(self):
        first = self.post(self.body())
        second = self.post(self.body())
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.data["code"], "already_exists")
        self.assertEqual(second.data["grant_id"], str(first.data["id"]))
        self.assertEqual(AccessGrant.objects.count(), 1)

    def test_other_operation_or_revoked_duplicate_is_allowed(self):
        first = self.post(self.body())
        self.assertEqual(self.post(self.body(operation="download")).status_code, 201)
        self.client.post(f"/api/grants/{first.data['id']}/revoke/")
        self.assertEqual(self.post(self.body()).status_code, 201)

    def test_create_is_logged_with_success_and_failure(self):
        self.post(self.body())
        self.post(self.body())                       # تکراری
        self.post(self.body(operation="bad"))        # نامعتبر
        success = ActivityLog.objects.filter(action="grant.create", result="success")
        failure = ActivityLog.objects.filter(action="grant.create", result="failure")
        self.assertEqual(success.count(), 1)
        self.assertEqual(failure.count(), 2)
        self.assertEqual(success.first().actor, self.admin)
        for log in failure:
            self.assertNotIn("bad", log.note)         # مقدار ورودی در سابقه نیست


class GrantRevokeTests(GrantTestBase):
    def test_revoke_sets_revoked_at_and_state(self):
        grant_id = self.post(self.body()).data["id"]
        response = self.client.post(f"/api/grants/{grant_id}/revoke/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["state"], "revoked")
        self.assertIsNotNone(response.data["revoked_at"])
        self.assertTrue(AccessGrant.objects.filter(pk=grant_id).exists())   # رکورد پاک نمی‌شود

    def test_revoking_twice_is_a_noop(self):
        grant_id = self.post(self.body()).data["id"]
        first = self.client.post(f"/api/grants/{grant_id}/revoke/")
        second = self.client.post(f"/api/grants/{grant_id}/revoke/")
        self.assertEqual(second.status_code, 200)
        self.assertEqual(first.data["revoked_at"], second.data["revoked_at"])
        logs = ActivityLog.objects.filter(action="grant.revoke")
        self.assertEqual(logs.count(), 2)
        self.assertTrue(any("بدون تغییر" in log.note for log in logs))

    def test_unknown_grant_is_404(self):
        self.assertEqual(self.client.post("/api/grants/999999/revoke/").status_code, 404)
        self.assertEqual(self.client.post("/api/grants/abc/revoke/").status_code, 404)

    def test_grant_opens_confidential_resource_only_for_granted_operation(self):
        reader = self.reader_client()
        self.assertEqual(reader.get(f"/api/resources/{self.resource.pk}/").status_code, 404)
        self.post(self.body(operation="read"))
        detail = reader.get(f"/api/resources/{self.resource.pk}/")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(
            detail.data["permissions"], {"preview": False, "read": True, "download": False})
        self.assertEqual(detail.data["access_status"], "partial")

    def test_revocation_applies_on_the_very_next_request(self):
        reader = self.reader_client()
        grant_id = self.post(self.body()).data["id"]
        self.assertEqual(reader.get("/api/resources/").data["count"], 1)
        self.client.post(f"/api/grants/{grant_id}/revoke/")
        self.assertEqual(reader.get("/api/resources/").data["count"], 0)
        self.assertEqual(reader.get(f"/api/resources/{self.resource.pk}/").status_code, 404)

    def test_scheduled_and_expired_grants_give_no_access(self):
        now = timezone.now()
        other = make_confidential("دوم")
        AccessGrant.objects.create(
            user=self.reader, resource=self.resource, operation="read",
            valid_from=now + timedelta(days=1))
        AccessGrant.objects.create(
            user=self.reader, resource=other, operation="read",
            valid_until=now - timedelta(seconds=1))
        self.assertEqual(self.reader_client().get("/api/resources/").data["count"], 0)


class GrantListTests(GrantTestBase):
    def setUp(self):
        super().setUp()
        now = timezone.now()
        self.group = Group.objects.create(name="گروه آزمون")
        self.other = make_confidential("دوم")
        self.third = make_confidential("سوم")
        self.active = AccessGrant.objects.create(
            user=self.reader, resource=self.resource, operation="read")
        self.revoked = AccessGrant.objects.create(
            group=self.group, category=self.category, operation="download", revoked_at=now)
        self.expired = AccessGrant.objects.create(
            user=self.reader, resource=self.other, operation="view_info",
            valid_until=now - timedelta(days=1))
        self.scheduled = AccessGrant.objects.create(
            user=self.reader, resource=self.third, operation="read",
            valid_from=now + timedelta(days=1))

    def ids(self, query):
        response = self.client.get("/api/grants/", query)
        self.assertEqual(response.status_code, 200, response.data)
        return {item["id"] for item in response.data["results"]}

    def test_filters(self):
        self.assertEqual(self.ids({"state": "active"}), {self.active.id})
        self.assertEqual(self.ids({"state": "revoked"}), {self.revoked.id})
        self.assertEqual(self.ids({"state": "expired"}), {self.expired.id})
        self.assertEqual(self.ids({"state": "scheduled"}), {self.scheduled.id})
        self.assertEqual(
            self.ids({"user": self.reader.pk}), {self.active.id, self.expired.id, self.scheduled.id})
        self.assertEqual(self.ids({"group": self.group.pk}), {self.revoked.id})
        self.assertEqual(self.ids({"resource": str(self.other.pk)}), {self.expired.id})
        self.assertEqual(self.ids({"category": self.category.pk}), {self.revoked.id})
        self.assertEqual(self.ids({"operation": "download"}), {self.revoked.id})

    def test_invalid_filter_values_are_rejected(self):
        for key, value in [
            ("user", "abc"), ("group", "abc"), ("category", "abc"),
            ("resource", "not-a-uuid"), ("operation", "bad"), ("state", "bad"),
        ]:
            with self.subTest(key):
                response = self.client.get("/api/grants/", {key: value})
                self.assertEqual(response.status_code, 400)
                self.assertIn(key, response.data["errors"])

    def test_list_is_paginated_newest_first(self):
        for i in range(10):
            AccessGrant.objects.create(
                user=self.reader, resource=make_confidential(f"r{i}"), operation="read")
        response = self.client.get("/api/grants/")
        self.assertEqual(response.data["count"], 14)
        self.assertEqual(response.data["page_size"], 10)
        self.assertEqual(response.data["total_pages"], 2)
        ids = [item["id"] for item in response.data["results"]]
        self.assertEqual(ids, sorted(ids, reverse=True))


class GrantPermissionTests(GrantTestBase):
    def test_guest_gets_401_and_non_admin_gets_403(self):
        grant_id = self.post(self.body()).data["id"]
        endpoints = [
            ("get", "/api/grants/", None),
            ("post", "/api/grants/", self.body(operation="download")),
            ("post", f"/api/grants/{grant_id}/revoke/", None),
        ]
        for user, expected in [(None, 401), (self.librarian, 403), (self.reader, 403)]:
            self.client.force_authenticate(user)
            for method, url, data in endpoints:
                with self.subTest(user=getattr(user, "username", "guest"), url=url):
                    response = getattr(self.client, method)(url, data, format="json")
                    self.assertEqual(response.status_code, expected)
        self.assertEqual(AccessGrant.objects.count(), 1)

    def test_put_patch_delete_are_not_allowed(self):
        grant_id = self.post(self.body()).data["id"]
        url = f"/api/grants/{grant_id}/"
        for method in ("put", "patch", "delete"):
            with self.subTest(method):
                self.assertEqual(getattr(self.client, method)(url).status_code, 405)


class ConcurrentGrantTests(APITransactionTestCase):
    def test_two_identical_creates_make_exactly_one_grant(self):
        admin = User.objects.create_user(
            "c_admin", "c_admin@example.com", "Str0ng-Pass-123", role="admin")
        reader = User.objects.create_user(
            "c_reader", "c_reader@example.com", "Str0ng-Pass-123", role="user")
        resource = make_confidential()
        body = {"user_id": reader.pk, "resource_id": str(resource.pk), "operation": "read"}

        def create_once(_):
            try:
                client = APIClient()
                client.force_authenticate(admin)
                return client.post("/api/grants/", body, format="json").status_code
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(create_once, range(2)))

        self.assertEqual(sorted(results), [201, 409])
        self.assertEqual(AccessGrant.objects.count(), 1)
