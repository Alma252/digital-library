from datetime import timedelta

from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APITestCase

from users.models import User

from .models import Author, FileVersion, Resource, ResourceFile

Status = Resource.Status
Policy = Resource.AccessPolicy
Extraction = FileVersion.ExtractionStatus


class PanelResourceTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.librarian = User.objects.create_user(username="panel-librarian", email="panel-librarian@example.com", role="librarian")
        cls.admin = User.objects.create_user(username="panel-admin", email="panel-admin@example.com", role="admin")
        cls.reader = User.objects.create_user(username="panel-reader", email="panel-reader@example.com", role="user")

    def setUp(self):
        self.url = reverse("panel-resource-list")
        self.client.force_authenticate(self.librarian)

    def resource(self, title, *, status=Status.DRAFT, policy=Policy.CONFIDENTIAL, **kwargs):
        return Resource.objects.create(title=title, status=status, access_policy=policy, **kwargs)

    def version(self, resource, file_type, state, *, current=True, file=None):
        file = file or ResourceFile.objects.create(resource=resource, file_type=file_type)
        return FileVersion.objects.create(
            file=file, original_name=f"book.{file_type}", size=100,
            is_current=current, extraction_status=state,
        )

    def results(self, **params):
        response = self.client.get(self.url, params)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["results"]

    def test_staff_only_read_only_and_deleted_resources_excluded(self):
        draft = self.resource("پیش‌نویس")
        archived = self.resource("بایگانی", status=Status.ARCHIVED)
        self.resource("حذف شده", is_deleted=True)
        for user, code in ((None, 401), (self.reader, 403), (self.librarian, 200), (self.admin, 200)):
            with self.subTest(role=user.role if user else "guest"):
                self.client.force_authenticate(user)
                response = self.client.get(self.url)
                self.assertEqual(response.status_code, code)
                if code == 200:
                    self.assertEqual(
                        {row["id"] for row in response.data["results"]}, {str(draft.pk), str(archived.pk)},
                    )
        self.assertEqual(self.client.post(self.url, {"title": "عنوان"}).status_code, 405)

    def test_search_uses_normalized_title_and_authors_only(self):
        match = self.resource("كِتاب‌هاى تاریخ ۱۴۰۳")
        match.authors.add(Author.objects.create(name="علي رضايى"))
        self.resource("مرجع", keywords="کتابهای تاریخ 1403 علی رضایی", publisher="کتابهای")
        self.resource("کتابهای تاریخ ۱۴۰۳", description="علی رضایی")
        self.assertEqual(
            [row["id"] for row in self.results(search="کتابهای 1403 رضا")], [str(match.pk)],
        )
        self.assertEqual([row["id"] for row in self.results(search="علي")], [str(match.pk)])

    def test_title_search_includes_resources_without_authors_with_fixed_query_count(self):
        without_authors = self.resource("كِتاب مبانی محاسبات ۱۴۰۳")
        with_authors = self.resource("کتاب مبانی مهندسی ۱۴۰۳")
        with_authors.authors.add(Author.objects.create(name="علی رضایی"))
        self.version(without_authors, "pdf", Extraction.DONE)
        self.version(with_authors, "epub", Extraction.PENDING)

        with self.assertNumQueries(5):
            rows = self.results(search="كتاب مبانی 1403")

        by_id = {row["id"]: row for row in rows}
        self.assertEqual(set(by_id), {str(without_authors.pk), str(with_authors.pk)})
        self.assertEqual(by_id[str(without_authors.pk)]["authors"], [])
        self.assertEqual(by_id[str(without_authors.pk)]["file_type"], "pdf")

    def test_file_type_and_extraction_apply_to_the_same_current_file(self):
        mixed = self.resource("دو فایل", status=Status.ARCHIVED, policy=Policy.RESTRICTED)
        pdf = self.version(mixed, "pdf", Extraction.DONE)
        self.version(mixed, "pdf", Extraction.PENDING, current=False, file=pdf.file)
        self.version(mixed, "epub", Extraction.PENDING)
        historical_only = self.resource("فقط نسخهٔ قدیمی")
        self.version(historical_only, "pdf", Extraction.DONE, current=False)
        no_files = self.resource("بدون فایل")
        self.assertEqual(
            [row["id"] for row in self.results(
                file_type="pdf", extraction="done", status="archived", access_policy="restricted",
            )], [str(mixed.pk)],
        )
        self.assertEqual(self.results(file_type="pdf", extraction="pending"), [])
        self.assertEqual([row["id"] for row in self.results(extraction="pending")], [str(mixed.pk)])
        self.assertEqual(
            {row["id"] for row in self.results(extraction="no_file")},
            {str(historical_only.pk), str(no_files.pk)},
        )
        self.assertEqual(self.results(file_type="pdf", extraction="no_file"), [])

    def test_response_order_pagination_and_prefetched_current_files(self):
        first = self.resource("عنوان اول", created_by=self.librarian)
        second = self.resource("عنوان دوم")
        newest = self.resource("آخرین ویرایش")
        author = Author.objects.create(name="نویسنده")
        first.authors.add(author)
        failed = self.version(first, "pdf", Extraction.FAILED)
        FileVersion.objects.filter(pk=failed.pk).update(extraction_error="خواندن ناموفق")
        self.version(first, "pdf", Extraction.DONE, current=False, file=failed.file)
        done = self.version(first, "epub", Extraction.DONE)
        now = timezone.now()
        FileVersion.objects.filter(pk=done.pk).update(extracted_at=now)
        Resource.objects.filter(pk__in=[first.pk, second.pk]).update(updated_at=now - timedelta(days=1))
        Resource.objects.filter(pk=newest.pk).update(updated_at=now)
        with self.assertNumQueries(5):
            rows = self.results()
        expected = [newest, *sorted([first, second], key=lambda resource: resource.pk)]
        self.assertEqual([row["id"] for row in rows], [str(resource.pk) for resource in expected])
        row = next(row for row in rows if row["id"] == str(first.pk))
        self.assertEqual(row["created_by"], {"id": self.librarian.pk, "username": self.librarian.username})
        self.assertEqual(row["authors"], [{"id": author.pk, "name": author.name}])
        self.assertEqual(row["file_type"], "epub")
        self.assertEqual([item["id"] for item in row["files"]], [failed.file_id, done.file_id])
        self.assertEqual(row["files"][0]["extraction_error"], "خواندن ناموفق")
        self.assertIsNone(row["files"][0]["extracted_at"])
        self.assertTrue(row["files"][1]["extracted_at"])
        self.assertIsNone(rows[0]["created_by"])
        self.assertIsNone(rows[0]["file_type"])
        self.assertEqual(rows[0]["files"], [])
        page = self.client.get(self.url, {"page_size": 1})
        self.assertEqual(page.data["count"], 3)
        self.assertEqual(page.data["total_pages"], 3)
        self.assertIn("page=2", page.data["next"])
        self.assertEqual(self.results(page=2, page_size=1)[0]["id"], str(expected[1].pk))

    def test_invalid_filters_return_field_errors(self):
        response = self.client.get(self.url, {
            "status": "invalid", "access_policy": "invalid", "file_type": "zip", "extraction": "ready",
        })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(set(response.data["errors"]), {"status", "access_policy", "file_type", "extraction"})
        response = self.client.get(self.url, {"search": "!"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("search", response.data["errors"])
