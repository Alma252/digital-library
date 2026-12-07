from pathlib import Path
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from .models import ActivityLog, FileVersion, Resource


class ResourceLifecycleTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        users = get_user_model().objects
        cls.admin = users.create_user("admin", "admin@example.com", role="admin")
        cls.librarian = users.create_user(
            "librarian", "librarian@example.com", role="librarian"
        )
        cls.reader = users.create_user("reader", "reader@example.com")
        cls.resource = Resource.objects.create(
            title="Lifecycle", access_policy=Resource.AccessPolicy.PUBLIC
        )
        cls.file = cls.resource.files.create(file_type="pdf")
        cls.version = cls.file.versions.create(
            stored_path="lifecycle.pdf",
            original_name="lifecycle.pdf",
            size=8,
            sha256="a" * 64,
        )

    def setUp(self):
        pk = self.resource.pk
        self.list_url = reverse("resource-list")
        self.detail_url = reverse("resource-detail", args=[pk])
        self.publish_url = reverse("resource-publish", args=[pk])
        self.archive_url = reverse("resource-archive", args=[pk])
        self.client.force_authenticate(self.librarian)

    def assert_audit(self, action, actor, result=ActivityLog.Result.SUCCESS):
        entry = ActivityLog.objects.get(action=action)
        self.assertEqual(entry.actor_id, actor.pk)
        self.assertEqual(entry.target_type, "resource")
        self.assertEqual(entry.target_id, str(self.resource.pk))
        self.assertEqual(entry.result, result)
        return entry

    def assert_status(self, expected):
        self.resource.refresh_from_db()
        self.assertEqual(self.resource.status, expected)

    def assert_publish_rejected(self, field):
        response = self.client.post(self.publish_url)
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(response.data["code"], "validation_error")
        self.assertEqual(set(response.data["errors"]), {field})
        entry = self.assert_audit(
            "resource.publish", self.librarian, ActivityLog.Result.FAILURE
        )
        self.assertIn(field, entry.note)
        self.assert_status(Resource.Status.DRAFT)

    def test_publish_updates_status_and_records_success(self):
        response = self.client.post(self.publish_url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], Resource.Status.PUBLISHED)
        self.assert_status(Resource.Status.PUBLISHED)
        self.assert_audit("resource.publish", self.librarian)

    def test_publish_without_title_records_failure(self):
        Resource.objects.filter(pk=self.resource.pk).update(title="   ")
        self.assert_publish_rejected("title")

    def test_publish_without_file_records_failure(self):
        self.file.delete()
        self.assert_publish_rejected("file")

    def test_publish_without_policy_records_failure(self):
        Resource.objects.filter(pk=self.resource.pk).update(access_policy="")
        self.assert_publish_rejected("access_policy")

    def test_publish_rejects_a_resource_with_only_a_noncurrent_file(self):
        FileVersion.objects.filter(pk=self.version.pk).update(is_current=False)
        self.assert_publish_rejected("file")

    def test_guest_and_reader_cannot_use_lifecycle_endpoints(self):
        for user, code in ((None, 401), (self.reader, 403)):
            self.client.force_authenticate(user)
            for method, url in (
                (self.client.post, self.publish_url),
                (self.client.post, self.archive_url),
                (self.client.delete, self.detail_url),
            ):
                with self.subTest(user=user, method=method.__name__, url=url):
                    self.assertEqual(method(url).status_code, code)
        self.assertFalse(ActivityLog.objects.exists())

    def test_librarian_cannot_delete(self):
        self.assertEqual(self.client.delete(self.detail_url).status_code, 403)
        self.resource.refresh_from_db()
        self.assertFalse(self.resource.is_deleted)
        self.assertFalse(ActivityLog.objects.exists())

    def test_archive_hides_resource_from_nonstaff_and_records_success(self):
        Resource.objects.filter(pk=self.resource.pk).update(status=Resource.Status.PUBLISHED)
        response = self.client.post(self.archive_url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], Resource.Status.ARCHIVED)
        self.assert_status(Resource.Status.ARCHIVED)
        self.assert_audit("resource.archive", self.librarian)

        for user, visible in (
            (None, False), (self.reader, False), (self.librarian, True), (self.admin, True)
        ):
            with self.subTest(user=user):
                self.client.force_authenticate(user)
                listing = self.client.get(self.list_url)
                self.assertEqual(listing.status_code, 200)
                ids = {str(item["id"]) for item in listing.data["results"]}
                self.assertEqual(str(self.resource.pk) in ids, visible)
                self.assertEqual(self.client.get(self.detail_url).status_code, 200 if visible else 404)

    def test_archive_rejects_draft_and_already_archived_resources(self):
        for current in (Resource.Status.DRAFT, Resource.Status.ARCHIVED):
            with self.subTest(current=current):
                Resource.objects.filter(pk=self.resource.pk).update(status=current)
                response = self.client.post(self.archive_url)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.data["errors"],
                    {"non_field_errors": ["فقط منبع منتشرشده را می‌شود بایگانی کرد."]},
                )
                self.assert_status(current)
        entries = ActivityLog.objects.filter(action="resource.archive")
        self.assertEqual(entries.count(), 2)
        for entry in entries:
            self.assertEqual(entry.result, ActivityLog.Result.FAILURE)
            self.assertEqual(entry.actor_id, self.librarian.pk)
            self.assertEqual(entry.target_id, str(self.resource.pk))

    def test_publish_again_does_not_create_another_audit_entry(self):
        first = self.client.post(self.publish_url)
        self.assertEqual(first.status_code, 200)
        second = self.client.post(self.publish_url)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(second.data["status"], Resource.Status.PUBLISHED)
        self.assertEqual(second.data["updated_at"], first.data["updated_at"])
        self.assert_audit("resource.publish", self.librarian)

    def test_archived_resource_can_be_published_again(self):
        Resource.objects.filter(pk=self.resource.pk).update(status=Resource.Status.ARCHIVED)
        response = self.client.post(self.publish_url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assert_status(Resource.Status.PUBLISHED)
        self.assert_audit("resource.publish", self.librarian)

    def test_admin_soft_delete_keeps_record_and_file_and_hides_resource(self):
        Resource.objects.filter(pk=self.resource.pk).update(status=Resource.Status.PUBLISHED)
        self.client.force_authenticate(self.admin)
        with TemporaryDirectory() as directory, self.settings(PRIVATE_FILE_STORAGE_ROOT=directory):
            stored_file = Path(directory) / self.version.stored_path
            stored_file.write_bytes(b"%PDF-1.7")
            self.assertEqual(self.client.delete(self.detail_url).status_code, 204)
            self.assertEqual(stored_file.read_bytes(), b"%PDF-1.7")

        self.resource.refresh_from_db()
        self.assertTrue(self.resource.is_deleted)
        self.assertIsNotNone(self.resource.deleted_at)
        self.assertTrue(self.resource.files.filter(pk=self.file.pk).exists())
        self.assertTrue(self.file.versions.filter(pk=self.version.pk).exists())
        self.assertEqual(self.client.delete(self.detail_url).status_code, 404)
        for user in (None, self.reader, self.librarian, self.admin):
            with self.subTest(user=user):
                self.client.force_authenticate(user)
                self.assertEqual(self.client.get(self.detail_url).status_code, 404)
        self.assert_audit("resource.delete", self.admin)
