from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from library.models import Resource


class DiscussionTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.user = User.objects.create(username="reader", email="u@test.io")
        self.admin = User.objects.create(username="manager", email="a@test.io", role="admin")
        self.book = Resource.objects.create(title="داستان", status="published", access_policy="public")
        self.url = f"/api/resources/{self.book.id}/comments/"

    def test_guest_and_badges(self):
        self.assertEqual(self.client.post(self.url, {"body": "hello"}).status_code, 401)
        self.client.force_authenticate(self.user)
        root = self.client.post(self.url, {"body": " نظر ", "is_admin": True, "author": "fake"})
        self.assertEqual(root.status_code, 201)
        self.assertFalse(root.data["is_admin"])
        self.assertEqual(root.data["author"], "reader")
        data = {"body": "پاسخ", "parent": root.data["id"]}
        self.assertEqual(self.client.post(self.url, data).status_code, 403)
        self.client.force_authenticate(self.admin)
        answer = self.client.post(self.url, data)
        self.assertEqual(answer.status_code, 201)
        self.assertEqual(self.client.post(self.url, {**data, "parent": answer.data["id"]}).status_code, 404)
        other = Resource.objects.create(title="دیگر", status="published", access_policy="public")
        self.assertEqual(self.client.post(f"/api/resources/{other.id}/comments/", data).status_code, 404)
        self.client.force_authenticate(None)
        thread = self.client.get(self.url).data["results"][0]
        self.assertEqual(thread["body"], "نظر")
        self.assertTrue(thread["replies"][0]["is_admin"])
        self.book.delete()
        from .models import BookComment
        self.assertEqual(BookComment.objects.count(), 0)

    def test_visibility_and_validation(self):
        self.client.force_authenticate(self.user)
        for text in ("   ", "a" * 1501):
            self.assertEqual(self.client.post(self.url, {"body": text}).status_code, 400)
        for changes in ({"access_policy": "confidential"}, {"status": "draft"}, {"is_deleted": True}):
            Resource.objects.filter(pk=self.book.pk).update(
                **{"access_policy": "public", "status": "published", **changes}
            )
            self.assertEqual(self.client.get(self.url).status_code, 404)
            self.assertEqual(self.client.post(self.url, {"body": "نظر"}).status_code, 404)
