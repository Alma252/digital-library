from rest_framework.test import APITestCase

from .models import Author, Category


class CategoryLookupTests(APITestCase):
    def test_guest_gets_plain_list_with_parent(self):
        root = Category.objects.create(name="تاریخ")
        child = Category.objects.create(name="تاریخ معاصر", parent=root)

        response = self.client.get("/api/categories/")

        self.assertEqual(response.status_code, 200)
        self.assertIsInstance(response.data, list)      # بدون صفحه‌بندی
        by_id = {item["id"]: item for item in response.data}
        self.assertIsNone(by_id[root.id]["parent"])
        self.assertEqual(by_id[child.id]["parent"], root.id)
        self.assertEqual(set(by_id[root.id]), {"id", "name", "parent"})

    def test_categories_are_ordered_by_name(self):
        Category.objects.create(name="ب")
        Category.objects.create(name="الف")

        response = self.client.get("/api/categories/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["name"] for item in response.data], ["الف", "ب"])


class AuthorLookupTests(APITestCase):
    def test_search_matches_part_of_name(self):
        Author.objects.create(name="حسین مرادی")
        Author.objects.create(name="سارا احمدی")

        response = self.client.get("/api/authors/", {"search": "مرادی"})

        self.assertEqual(response.status_code, 200)
        self.assertIsInstance(response.data, list)
        self.assertEqual([a["name"] for a in response.data], ["حسین مرادی"])
        self.assertEqual(set(response.data[0]), {"id", "name"})

    def test_result_is_limited_to_twenty(self):
        for i in range(25):
            Author.objects.create(name=f"نویسنده {i:02d}")

        response = self.client.get("/api/authors/")

        self.assertEqual(len(response.data), 20)

    def test_empty_and_unmatched_search(self):
        Author.objects.create(name="سارا احمدی")
        self.assertEqual(len(self.client.get("/api/authors/", {"search": "   "}).data), 1)
        self.assertEqual(self.client.get("/api/authors/", {"search": "ناموجود"}).data, [])