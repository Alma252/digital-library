import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

from django.db import connections
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient, APITransactionTestCase

from users.models import User

from .models import (
    AccessGrant, ActivityLog, Category, FileText, FileVersion, Plan, Resource, ResourceFile, Tag, UsageEvent,
)


class PurgeTests(APITransactionTestCase):
    def setUp(self):
        self.admin = User.objects.create_user("admin", email="a@example.test", role="admin")
        self.librarian = User.objects.create_user("librarian", email="l@example.test", role="librarian")
        self.client.force_authenticate(self.admin)
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name) / "private"
        self.root.mkdir()
        settings = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root)
        settings.enable()
        self.addCleanup(settings.disable)

    def resource(self, title="منبع محرمانه", deleted=True):
        return Resource.objects.create(
            title=title, is_deleted=deleted, deleted_at=timezone.now() if deleted else None,
        )

    def delete(self, resource, title, client=None):
        return (client or self.client).delete(
            reverse("resource-purge", args=[resource.pk]), {"confirm_title": title}, format="json",
        )

    def test_purge_removes_records_and_every_version_only_after_commit(self):
        resource = self.resource()
        file = ResourceFile.objects.create(resource=resource, file_type="pdf")
        old = FileVersion.objects.create(
            file=file, original_name="old.pdf", size=3, stored_path="old.pdf", is_current=False,
        )
        current = FileVersion.objects.create(
            file=file, original_name="current.pdf", size=3, stored_path="current.pdf",
        )
        for version in (old, current):
            (self.root / version.stored_path).write_bytes(b"pdf")
            FileText.objects.create(version=version, text="متن")
        tag = Tag.objects.create(name="برچسب")
        resource.tags.add(tag)
        plan = Plan.objects.create(name="طرح", duration_days=7)
        plan.covered_resources.add(resource)
        UsageEvent.objects.create(resource=resource, kind="download")
        AccessGrant.objects.create(resource=resource, user=self.librarian, operation="read")

        response = self.delete(resource, f" {resource.title} ")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data, {"id": str(resource.pk), "removed_files": 2, "failed_files": 0})
        for model in (Resource, ResourceFile, FileVersion, FileText, UsageEvent, AccessGrant):
            self.assertFalse(model.objects.exists(), model.__name__)
        self.assertFalse(plan.covered_resources.exists())
        self.assertFalse(tag.resources.exists())
        self.assertEqual(list(self.root.iterdir()), [])
        audit = ActivityLog.objects.get(action="resource.purge")
        self.assertEqual(audit.target_id, str(resource.pk))
        self.assertNotIn(resource.title, audit.note)

    def test_rejected_requests_are_audited_without_removing_resource(self):
        resource = self.resource()
        active = self.resource("فعال", deleted=False)
        self.client.force_authenticate(None)
        self.assertEqual(self.delete(resource, resource.title).status_code, 401)
        self.client.force_authenticate(self.librarian)
        self.assertEqual(self.delete(resource, resource.title).status_code, 403)
        self.client.force_authenticate(self.admin)
        response = self.delete(active, active.title)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "not_deleted")
        self.assertIn("confirm_title", self.delete(resource, "عنوان دیگر").data["errors"])
        self.assertEqual(Resource.objects.count(), 2)
        self.assertEqual(ActivityLog.objects.filter(action="resource.purge", result="failure").count(), 4)

    def test_disk_failures_do_not_restore_db_or_remove_outside_files(self):
        resource = self.resource()
        outside = self.root.parent / "outside.pdf"
        outside.write_bytes(b"safe")
        file = ResourceFile.objects.create(resource=resource, file_type="pdf")
        for path in ("../outside.pdf", "missing.pdf"):
            FileVersion.objects.create(file=file, original_name=path, stored_path=path, size=1)
        with self.assertLogs("library.purge_views", level="ERROR"):
            response = self.delete(resource, resource.title)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["failed_files"], 2)
        self.assertEqual(response.data["removed_files"], 0)
        self.assertTrue(outside.exists())
        self.assertFalse(Resource.objects.exists())

    def test_simultaneous_requests_give_one_success_and_one_not_found(self):
        resource = self.resource()
        start = Barrier(2)

        def purge():
            client = APIClient()
            client.force_authenticate(self.admin)
            try:
                start.wait(timeout=10)
                return self.delete(resource, resource.title, client=client).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            outcomes = list(executor.map(lambda _: purge(), range(2)))
        self.assertEqual(sorted(outcomes), [200, 404])

    def test_panel_deleted_filter_preserves_other_filters(self):
        deleted = self.resource()
        deleted.language = "fa"
        deleted.save(update_fields=["language"])
        category = Category.objects.create(name="ادبیات")
        deleted.categories.add(category)
        self.resource("فعال", deleted=False)
        self.resource("حذف شدهٔ دیگر")
        url = reverse("panel-resource-list")
        response = self.client.get(url, {"deleted": "true", "language": "fa", "category": category.pk})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["id"], str(deleted.pk))
        self.assertTrue(response.data["results"][0]["deleted_at"])
        normal = self.client.get(url, {"deleted": "false"})
        self.assertEqual(normal.data["count"], 1)
        self.assertNotIn("deleted_at", normal.data["results"][0])
        self.assertEqual(self.client.get(url, {"deleted": "1"}).status_code, 400)
        self.client.force_authenticate(self.librarian)
        self.assertEqual(self.client.get(url, {"deleted": "true"}).status_code, 403)
