from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from rest_framework.test import APITestCase

from users.models import User

from .models import ActivityLog, Author, Category, LibrarianScope, Resource, Tag


class BulkImportTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.librarian = User.objects.create_user("librarian", email="l@example.test", role="librarian")
        cls.reader = User.objects.create_user("reader", email="r@example.test", role="user")
        cls.category = Category.objects.create(name="کتاب")
        cls.tag = Tag.objects.create(name="تاریخ")

    def setUp(self):
        self.client.force_authenticate(self.librarian)
        self.url = reverse("resource-bulk")

    def upload(self, content, filename="books.csv", **form):
        if isinstance(content, str):
            content = content.encode()
        return self.client.post(self.url, {
            "file": SimpleUploadedFile(filename, content), **form,
        }, format="multipart")

    def test_staff_template_and_upload_permissions(self):
        template_url = reverse("resource-bulk-template")
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(template_url).status_code, 401)
        self.assertEqual(self.upload("title\nBook").status_code, 401)
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.get(template_url).status_code, 403)
        self.assertEqual(self.upload("title\nBook").status_code, 403)
        self.client.force_authenticate(self.librarian)
        template = self.client.get(template_url)
        self.assertEqual(template.status_code, 200)
        self.assertTrue(template.content.startswith(b"\xef\xbb\xbf"))
        self.assertEqual(self.upload(template.content).data["total"], 0)

    def test_bad_file_or_option_has_no_side_effects(self):
        for content, file_name, form, code in (
            ("title,title\nA,B", "books.csv", {}, 400),
            ("title,other\nA,B", "books.csv", {}, 400),
            ("authors\nA", "books.csv", {}, 400),
            ('title\nGood\n"unclosed', "books.csv", {}, 400),
            (b"title\n\xff", "books.csv", {}, 400),
            ("title\n" + "\n".join(f"Book {i}" for i in range(201)), "books.csv", {}, 400),
            ("title\nBook", "books.txt", {}, 415),
            (b"x" * (1024 * 1024 + 1), "books.csv", {}, 413),
            ("title\nBook", "books.csv", {"allow_similar": "yes"}, 400),
        ):
            with self.subTest(filename=file_name, options=form, code=code):
                self.assertEqual(self.upload(content, file_name, **form).status_code, code)
        self.assertFalse(Resource.objects.exists())
        self.assertFalse(ActivityLog.objects.filter(action="resource.bulk_import").exists())

    def test_rows_are_independent_and_duplicates_warn_or_skip(self):
        author = Author.objects.create(name="علی رضایی")
        csv = (
            "\ufefftitle,authors,categories,tags,publication_year,calendar,description\n"
            'کتاب اول,علي رضايي|نویسنده جدید,كتاب,تاريخ,1400,shamsi,"خط اول\nخط دوم"\n'
            "كتاب-اول,نویسندهٔ ردیف ردشده,كتاب,تاريخ,,,\n"
            "کتاب دوم,نویسنده نامعتبر,ناشناخته,تاريخ,,,\n"
            "کتاب سوم,نویسنده نامعتبر,كتاب,ناشناخته,,,\n"
            "کتاب چهارم,نویسنده نامعتبر,كتاب,تاريخ,1400,,\n"
        )
        response = self.upload(csv)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({key: response.data[key] for key in ("created", "skipped", "rejected")}, {
            "created": 1, "skipped": 1, "rejected": 3,
        })
        first, second, third, fourth, fifth = response.data["rows"]
        self.assertEqual([row["row"] for row in response.data["rows"]], [2, 4, 5, 6, 7])
        self.assertEqual(second["warnings"][0]["resource_ids"], [first["resource_id"]])
        self.assertIn("categories", third["errors"])
        self.assertIn("tags", fourth["errors"])
        self.assertIn("calendar", fifth["errors"])
        self.assertEqual(Author.objects.count(), 2)
        resource = Resource.objects.get(pk=first["resource_id"])
        self.assertEqual(resource.status, Resource.Status.DRAFT)
        self.assertEqual(resource.created_by, self.librarian)
        self.assertIn(author, resource.authors.all())
        self.assertEqual(list(resource.categories.all()), [self.category])
        self.assertEqual(list(resource.tags.all()), [self.tag])
        self.assertEqual(self.upload(csv).data["created"], 0)
        accepted = self.upload("title\nكتاب اول\n", allow_similar="true").data["rows"][0]
        self.assertEqual(accepted["status"], "created")
        self.assertEqual(accepted["warnings"][0]["resource_ids"], [first["resource_id"]])
        self.assertEqual(ActivityLog.objects.filter(action="resource.bulk_import").count(), 3)

    def test_scoped_librarian_cannot_import_outside_category_or_see_hidden_duplicates(self):
        scope = LibrarianScope.objects.create(user=self.librarian)
        scope.categories.add(self.category)
        Category.objects.create(name="دسته بیرونی")
        hidden = Resource.objects.create(title="عنوان محرمانه", access_policy="confidential")
        response = self.upload(
            "title,categories\nعنوان محرمانه,كتاب\nمنبع خارج از محدوده,دسته بیرونی\n"
        )
        self.assertEqual(response.status_code, 200, response.data)
        first, second = response.data["rows"]
        self.assertEqual(first["status"], "created")
        self.assertEqual(first["warnings"], [])
        self.assertNotEqual(first["resource_id"], str(hidden.pk))
        self.assertEqual(second["status"], "rejected")
        self.assertIn("categories", second["errors"])
