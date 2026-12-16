import hashlib
import tempfile
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from users.models import User

from .models import (
    AccessGrant, Category, FileVersion, Plan, Resource, ResourceFile, Subscription, UsageEvent,
)

P = Resource.AccessPolicy
PDF = b"%PDF-1.4\nfake pdf bytes for the delivery test\n%%EOF\n"
EPUB = b"PK\x03\x04fake epub bytes for the delivery test"
OLD_PDF = b"%PDF-1.4\nold version bytes\n%%EOF\n"


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", "Str0ng-Pass-123", role=role)


class DeliveryBase(APITestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        override = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root)
        override.enable()
        self.addCleanup(override.disable)
        self.admin = make_user("d_admin", "admin")
        self.librarian = make_user("d_lib", "librarian")
        self.reader = make_user("d_reader", "user")

    def make_resource(self, title="کتاب", policy=P.PUBLIC, status=Resource.Status.PUBLISHED, **fields):
        return Resource.objects.create(title=title, access_policy=policy, status=status, **fields)

    def add_file(self, resource, content=PDF, kind="pdf", name="book.pdf", current=True):
        relative = Path("ab") / f"{uuid.uuid4().hex}.{kind}"
        target = self.root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        resource_file, _ = ResourceFile.objects.get_or_create(resource=resource, file_type=kind)
        return FileVersion.objects.create(
            file=resource_file, stored_path=relative.as_posix(), original_name=name,
            size=len(content), sha256=hashlib.sha256(content + uuid.uuid4().bytes).hexdigest(),
            is_current=current,
        )

    def client_for(self, user):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        return client

    def url(self, resource, action):
        return f"/api/resources/{resource.pk}/{action}/"

    def fetch(self, resource, action, user=None, query=None, **extra):
        return self.client_for(user).get(self.url(resource, action), query or {}, **extra)

    @staticmethod
    def body(response):
        data = b"".join(response.streaming_content)
        if not response.closed:  # تست‌کلاینت هنگام تمام‌شدن استریم خودش پاسخ را می‌بندد
            response.close()
        return data

    def events(self, **filters):
        return UsageEvent.objects.filter(**filters)


class DeliveryResponseTests(DeliveryBase):
    def test_guest_reads_a_public_pdf_with_correct_headers(self):
        resource = self.make_resource()
        version = self.add_file(resource)
        response = self.fetch(resource, "read")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertEqual(response["Content-Length"], str(len(PDF)))
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        self.assertEqual(response["Content-Disposition"], 'inline; filename="book.pdf"')
        self.assertNotIn(Path(version.stored_path).name, response["Content-Disposition"])
        self.assertEqual(self.body(response), PDF)

    def test_download_is_an_attachment_and_epub_has_its_own_type(self):
        resource = self.make_resource()
        self.add_file(resource, content=EPUB, kind="epub", name="book.epub")
        response = self.fetch(resource, "download")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/epub+zip")
        self.assertEqual(response["Content-Disposition"], 'attachment; filename="book.epub"')
        self.assertEqual(self.body(response), EPUB)

    def test_persian_file_name_has_an_ascii_fallback_and_filename_star(self):
        resource = self.make_resource()
        name = "کتاب می‌خواهم.pdf"
        self.add_file(resource, name=name)
        header = self.fetch(resource, "download")["Content-Disposition"]
        self.assertEqual(
            header,
            f"attachment; filename=\"file.pdf\"; filename*=UTF-8''{quote(name, safe='')}",
        )
        self.assertIn("%E2%80%8C", header)                     # نیم‌فاصله حفظ می‌شود
        self.assertTrue(self.fetch(resource, "read")["Content-Disposition"].startswith("inline; "))

    def test_unsafe_original_names_are_sanitized(self):
        resource = self.make_resource()
        self.add_file(resource, name="../../etc/passwd")
        self.assertEqual(
            self.fetch(resource, "download")["Content-Disposition"],
            'attachment; filename="passwd.pdf"')
        other = self.make_resource("دیگر")
        self.add_file(other, name='a"b\nc.pdf')
        header = self.fetch(other, "download")["Content-Disposition"]
        self.assertNotIn("\n", header)
        self.assertEqual(header, 'attachment; filename="abc.pdf"')

    def test_accept_header_does_not_cause_406_and_head_is_not_allowed(self):
        resource = self.make_resource()
        self.add_file(resource)
        response = self.fetch(resource, "read", HTTP_ACCEPT="application/pdf")
        self.assertEqual(response.status_code, 200)
        self.body(response)
        self.assertEqual(self.client.head(self.url(resource, "read")).status_code, 405)
        self.assertEqual(self.events().count(), 1)             # HEAD رویداد نساخت

    def test_invalid_token_gets_401_even_for_a_public_resource(self):
        resource = self.make_resource()
        self.add_file(resource)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        response = client.get(self.url(resource, "read"))
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["code"], "unauthorized")
        self.assertEqual(self.events().count(), 0)

    def test_errors_use_the_contract_json_shape(self):
        resource = self.make_resource(policy=P.CONFIDENTIAL)
        self.add_file(resource)
        response = self.fetch(resource, "read")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "not_found")


class DeliveryAccessTests(DeliveryBase):
    def test_visibility_and_permission_matrix(self):
        resources = {
            policy: self.make_resource(f"منبع {policy}", policy=policy)
            for policy in (P.PUBLIC, P.REGISTERED, P.SUBSCRIPTION, P.RESTRICTED, P.CONFIDENTIAL)
        }
        for resource in resources.values():
            self.add_file(resource)
        expected = {
            # policy: (guest، user عادی بدون اشتراک و مجوز)
            P.PUBLIC: (200, 200),
            P.REGISTERED: (404, 200),
            P.SUBSCRIPTION: (404, 403),
            P.RESTRICTED: (404, 404),
            P.CONFIDENTIAL: (404, 404),
        }
        for policy, (guest_status, user_status) in expected.items():
            for action in ("read", "download"):
                for label, user, wanted in (
                    ("guest", None, guest_status), ("user", self.reader, user_status),
                ):
                    with self.subTest(policy=policy, action=action, user=label):
                        response = self.fetch(resources[policy], action, user)
                        self.assertEqual(response.status_code, wanted)
                        if response.status_code == 200:
                            self.body(response)
        for policy, resource in resources.items():              # کارکنان همه را می‌خوانند
            for staff in (self.librarian, self.admin):
                with self.subTest(policy=policy, staff=staff.username):
                    response = self.fetch(resource, "download", staff)
                    self.assertEqual(response.status_code, 200)
                    self.body(response)

    def test_subscription_policy_follows_active_subscription_and_coverage(self):
        category = Category.objects.create(name="علوم")
        plan = Plan.objects.create(name="ماهانه", duration_days=30)
        plan.covered_categories.add(category)
        resource = self.make_resource(policy=P.SUBSCRIPTION)
        resource.categories.add(category)
        self.add_file(resource)
        now = timezone.now()

        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 403)
        subscription = Subscription.objects.create(
            user=self.reader, plan=plan, status="active",
            start_date=now - timedelta(days=1), end_date=now + timedelta(days=29))
        for action in ("read", "download"):
            response = self.fetch(resource, action, self.reader)
            self.assertEqual(response.status_code, 200)
            self.body(response)
        Subscription.objects.filter(pk=subscription.pk).update(end_date=now - timedelta(seconds=1))
        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 403)
        Subscription.objects.filter(pk=subscription.pk).update(
            end_date=now + timedelta(days=5), status="cancelled")
        self.assertEqual(self.fetch(resource, "download", self.reader).status_code, 403)

    def test_grant_opens_only_the_granted_operation_and_revocation_is_immediate(self):
        resource = self.make_resource(policy=P.CONFIDENTIAL)
        self.add_file(resource)
        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 404)
        grant = AccessGrant.objects.create(user=self.reader, resource=resource, operation="read")
        response = self.fetch(resource, "read", self.reader)
        self.assertEqual(response.status_code, 200)
        self.body(response)
        self.assertEqual(self.fetch(resource, "download", self.reader).status_code, 403)
        grant.revoked_at = timezone.now()
        grant.save()
        self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 404)

    def test_draft_archived_and_deleted_resources(self):
        draft = self.make_resource("پیش‌نویس", status=Resource.Status.DRAFT)
        archived = self.make_resource("بایگانی", status=Resource.Status.ARCHIVED)
        deleted = self.make_resource("حذف‌شده", is_deleted=True)
        for resource in (draft, archived, deleted):
            self.add_file(resource)
        for resource in (draft, archived):
            self.assertEqual(self.fetch(resource, "read", None).status_code, 404)
            self.assertEqual(self.fetch(resource, "read", self.reader).status_code, 404)
            staff = self.fetch(resource, "read", self.librarian)
            self.assertEqual(staff.status_code, 200)
            self.body(staff)
        for user in (None, self.reader, self.librarian, self.admin):
            self.assertEqual(self.fetch(deleted, "read", user).status_code, 404)
            self.assertEqual(self.fetch(deleted, "download", user).status_code, 404)

    def test_unknown_resource_is_404(self):
        client = self.client_for(None)
        self.assertEqual(client.get(f"/api/resources/{uuid.uuid4()}/read/").status_code, 404)

    def test_preview_is_forbidden_for_everyone_who_can_see_the_resource(self):
        public = self.make_resource()
        self.add_file(public)
        hidden = self.make_resource("محرمانه", policy=P.CONFIDENTIAL)
        self.add_file(hidden)
        for user in (None, self.reader, self.librarian, self.admin):
            response = self.fetch(public, "preview", user)
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.data["code"], "forbidden")
        self.assertEqual(self.fetch(hidden, "preview", None).status_code, 404)
        self.assertEqual(self.fetch(hidden, "preview", self.reader).status_code, 404)
        self.assertEqual(self.fetch(hidden, "preview", self.admin).status_code, 403)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        self.assertEqual(client.get(self.url(public, "preview")).status_code, 401)
        self.assertEqual(self.events().count(), 0)

    def test_rejected_requests_do_not_create_usage_events(self):
        resource = self.make_resource(policy=P.SUBSCRIPTION)
        self.add_file(resource)
        self.fetch(resource, "read", self.reader)                      # 403
        self.fetch(resource, "read", None)                             # 404
        self.fetch(resource, "preview", self.admin)                    # 403
        self.assertEqual(self.events().count(), 0)


class DeliveryFileSelectionTests(DeliveryBase):
    def setUp(self):
        super().setUp()
        self.resource = self.make_resource()
        self.pdf = self.add_file(self.resource)
        self.epub = self.add_file(self.resource, content=EPUB, kind="epub", name="book.epub")

    def test_default_is_the_lowest_file_id_and_file_param_selects_another(self):
        response = self.fetch(self.resource, "read")
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertEqual(self.body(response), PDF)
        chosen = self.fetch(self.resource, "read", query={"file": self.epub.file_id})
        self.assertEqual(chosen["Content-Type"], "application/epub+zip")
        self.assertEqual(self.body(chosen), EPUB)

    def test_only_the_current_version_is_delivered(self):
        old = self.add_file(self.resource, content=OLD_PDF, current=False)
        FileVersion.objects.filter(pk=self.pdf.pk).update(is_current=False)
        FileVersion.objects.filter(pk=old.pk).update(is_current=False)
        newest = self.add_file(self.resource, content=PDF + b"new", name="new.pdf")
        response = self.fetch(self.resource, "download", query={"file": newest.file_id})
        self.assertEqual(self.body(response), PDF + b"new")

    def test_invalid_and_foreign_file_params(self):
        other = self.make_resource("دیگر")
        foreign = self.add_file(other)
        for value in ("abc", "", "1.5", "-1", "١٢"):
            with self.subTest(value=value):
                response = self.fetch(self.resource, "read", query={"file": value})
                self.assertEqual(response.status_code, 400)
                self.assertIn("file", response.data["errors"])
        for value in (999999, foreign.file_id):
            with self.subTest(value=value):
                self.assertEqual(
                    self.fetch(self.resource, "read", query={"file": value}).status_code, 404)
        self.assertEqual(self.events().count(), 0)

    def test_file_param_is_checked_after_access(self):
        hidden = self.make_resource("محرمانه", policy=P.CONFIDENTIAL)
        self.add_file(hidden)
        response = self.fetch(hidden, "read", None, query={"file": "abc"})
        self.assertEqual(response.status_code, 404)             # نه ۴۰۰

    def test_resource_without_a_current_file_is_404_without_event(self):
        empty = self.make_resource("بی‌فایل")
        self.assertEqual(self.fetch(empty, "read").status_code, 404)
        stale = self.make_resource("فقط نسخه‌ی قدیمی")
        self.add_file(stale, current=False)
        self.assertEqual(self.fetch(stale, "download").status_code, 404)
        self.assertEqual(self.events().count(), 0)


class DeliveryEventTests(DeliveryBase):
    def setUp(self):
        super().setUp()
        self.resource = self.make_resource()
        self.version = self.add_file(self.resource)

    def test_read_and_download_create_separate_successful_events(self):
        self.body(self.fetch(self.resource, "read", self.reader))
        self.body(self.fetch(self.resource, "download"))
        self.body(self.fetch(self.resource, "download", self.admin))
        read = self.events(kind=UsageEvent.Kind.READ).get()
        self.assertEqual((read.user, read.resource, read.success), (self.reader, self.resource, True))
        downloads = self.events(kind=UsageEvent.Kind.DOWNLOAD, success=True)
        self.assertEqual(downloads.count(), 2)
        self.assertEqual(downloads.filter(user__isnull=True).count(), 1)     # مهمان
        self.assertFalse(self.events(kind=UsageEvent.Kind.PAGE_VIEW).exists())

    def test_missing_file_on_disk_is_404_with_a_failed_event(self):
        (self.root / self.version.stored_path).unlink()
        response = self.fetch(self.resource, "read", self.reader)
        self.assertEqual(response.status_code, 404)
        event = self.events().get()
        self.assertEqual((event.kind, event.success), (UsageEvent.Kind.READ, False))
        self.assertEqual(event.user, self.reader)

    def test_path_outside_the_private_folder_is_never_served(self):
        FileVersion.objects.filter(pk=self.version.pk).update(stored_path="../../etc/passwd")
        response = self.fetch(self.resource, "download")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.events().get().success, False)

    def test_failure_to_record_the_event_does_not_block_the_file(self):
        with patch("library.delivery_views.UsageEvent.objects.create", side_effect=RuntimeError("db")):
            response = self.fetch(self.resource, "read")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(self.body(response), PDF)
        self.assertEqual(self.events().count(), 0)
