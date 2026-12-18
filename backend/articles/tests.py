from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from library.models import Category
from .models import ArticleComment, Rating


class ArticlesTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.writer = User.objects.create(username="editor", email="a@test.local", role="admin")
        self.reader = User.objects.create(username="reader", email="b@test.local")
        self.category = Category.objects.create(name="ادبیات")
        self.client.force_authenticate(self.writer)
        self.payload = {"title": "نگاهی به شعر", "category": self.category.id, "body": "الف" * 250}
        self.base = "/api/articles/"
        result = self.client.post(self.base, self.payload)
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.data["author"], "editor")
        self.url = self.base + str(result.data["id"]) + "/"

    def test_listing_and_writes(self):
        self.assertEqual(self.client.post(self.base, {"body": " ", "title": "x"}).status_code, 400)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.post(self.base, self.payload).status_code, 401)
        self.assertEqual(self.client.get(self.base, {"category": 12345}).data["count"], 0)
        row = self.client.get(self.base, {"category": self.category.id}).data["results"][0]
        self.assertEqual(row["category_name"], "ادبیات")
        self.assertEqual(len(row["excerpt"]), 180)
        self.assertNotIn("body", row)
        self.assertEqual(self.client.get(self.url).data["body"], self.payload["body"])
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.post(self.base, self.payload).status_code, 403)
        self.assertEqual(self.client.patch(self.url, {"title": "x"}).status_code, 403)
        self.assertEqual(self.client.delete(self.url).status_code, 403)
        self.client.force_authenticate(self.writer)
        self.assertEqual(self.client.patch(self.url, {"title": "ویرایش"}).data["title"], "ویرایش")

    def test_rating_replaces_own_vote_and_hides_other_votes(self):
        rating = self.url + "rating/"
        self.client.force_authenticate(None)
        self.assertEqual(self.client.put(rating, {"score": 4}).status_code, 401)
        self.client.force_authenticate(self.reader)
        for value in (0, 6, 2.5):
            self.assertEqual(self.client.put(rating, {"score": value}).status_code, 400)
        for value in (1, 4):
            result = self.client.put(rating, {"score": value})
            self.assertEqual(result.data["my_score"], value)
            self.assertEqual(result.data["votes"], 1)
        self.client.force_authenticate(self.writer)
        self.assertIsNone(self.client.get(self.url).data["my_score"])
        result = self.client.put(rating, {"score": 5})
        self.assertEqual(result.data["average"], 4.5)
        self.assertEqual(result.data["votes"], 2)

    def test_article_discussion_and_cascade(self):
        comments = self.url + "comments/"
        self.client.force_authenticate(self.reader)
        root = self.client.post(comments, {"body": "نظر"}).data
        self.client.put(self.url + "rating/", {"score": 3})
        self.client.force_authenticate(self.writer)
        self.client.post(comments, {"body": "پاسخ", "parent": root["id"]})
        self.assertTrue(self.client.get(comments).data["results"][0]["replies"][0]["is_admin"])
        self.assertEqual(self.client.delete(self.url).status_code, 204)
        self.assertEqual(self.client.get(comments).status_code, 404)
        self.assertFalse(ArticleComment.objects.exists())
        self.assertFalse(Rating.objects.exists())
