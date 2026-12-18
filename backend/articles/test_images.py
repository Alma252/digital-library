from io import BytesIO

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image
from rest_framework.test import APITestCase

from library.models import Category
from .models import Article, ArticleImage


def upload(fmt="PNG", size=(1000, 500)):
    stream = BytesIO()
    Image.new("RGB", size, "#224488").save(stream, fmt)
    return SimpleUploadedFile("article." + fmt.lower(), stream.getvalue(), "image/" + fmt.lower())


class ImageTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.editor = User.objects.create(username="editor", email="editor@example.org", role="admin")
        self.reader = User.objects.create(username="reader", email="reader@example.org")
        self.client.force_authenticate(self.editor)
        self.base = "/api/articles/"
        self.article = Article.objects.create(title="قدیمی", body="متن", author=self.editor)
        self.url = f"{self.base}{self.article.id}/"

    def test_guest_can_read_two_sizes_without_exposing_binary_in_json(self):
        data = {"title": "تصویر", "body": "مقاله", "image": upload("JPEG", (2000, 1125)), "category": ""}
        result = self.client.post(self.base, data, format="multipart")
        self.assertEqual(result.status_code, 201, result.data)
        self.client.force_authenticate(None)
        row = self.client.get(self.base).data["results"][0]
        self.assertNotIn("image", row)
        for key, width in (("image_url", 1600), ("thumbnail_url", 480)):
            self.assertEqual(row[key], result.data[key])
            response = self.client.get(row[key], HTTP_ACCEPT="image/webp,image/*")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Content-Type"], "image/webp")
            with Image.open(BytesIO(response.content)) as image:
                self.assertEqual(image.size, (width, width * 9 // 16))

    def test_existing_article_replace_keep_and_clear(self):
        self.assertIsNone(self.client.get(self.url).data["image_url"])
        self.assertEqual(self.client.get(self.url + "image/").status_code, 404)
        category = Category.objects.create(name="شعر")
        self.article.category = category
        self.article.save()
        self.client.put(self.url + "rating/", {"score": 5})
        self.client.post(self.url + "comments/", {"body": "نظر"})
        first = self.client.patch(self.url, {"image": upload(), "category": ""}, format="multipart")
        self.assertIsNone(first.data["category"])
        original = first.data["image_url"]
        self.assertTrue(original)
        self.assertEqual(self.client.patch(self.url, {"title": "ویرایش"}).data["image_url"], original)
        updated = self.client.patch(self.url, {"image": upload("WEBP")}, format="multipart")
        self.assertNotEqual(updated.data["image_url"], original)
        self.assertEqual(self.client.get(original).status_code, 404)
        self.assertEqual(ArticleImage.objects.count(), 1)
        cleared = self.client.patch(self.url, {"remove_image": True}, format="json")
        self.assertIsNone(cleared.data["thumbnail_url"])
        self.assertEqual(cleared.data["average"], 5)
        self.assertEqual(self.article.comments.count(), 1)
        self.assertFalse(ArticleImage.objects.exists())

    def test_validation_does_not_change_article_or_create_partial_post(self):
        for file in (
            SimpleUploadedFile("fake.png", b"unreadable", "image/png"),
            SimpleUploadedFile("large.jpg", b"0" * (5 * 1024 * 1024 + 1), "image/jpeg"),
            upload("GIF", (10, 10)),
        ):
            response = self.client.patch(self.url, {"title": "new", "image": file}, format="multipart")
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.post(self.base, {
            "title": "new", "body": "text", "image": upload(), "remove_image": "true",
        }, format="multipart").status_code, 400)
        self.assertEqual(Article.objects.get().title, "قدیمی")
        self.assertFalse(ArticleImage.objects.exists())

    def test_only_admin_can_write_and_delete_cascades(self):
        self.client.force_authenticate(self.reader)
        self.assertEqual(self.client.patch(self.url, {"image": upload()}, format="multipart").status_code, 403)
        self.client.force_authenticate(self.editor)
        self.client.patch(self.url, {"image": upload()}, format="multipart")
        self.assertTrue(ArticleImage.objects.exists())
        self.assertEqual(self.client.delete(self.url).status_code, 204)
        self.assertFalse(ArticleImage.objects.exists())
