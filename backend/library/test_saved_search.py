from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .models import Resource, SavedSearch

User = get_user_model()


class SavedSearchTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user("search-user", "search@example.com", "Str0ng-Pass-123")
        self.other = User.objects.create_user("search-other", "search-other@example.com", "Str0ng-Pass-123")
        self.public = Resource.objects.create(
            title="تاریخ معاصر", status="published", access_policy="public", language="fa",
        )
        Resource.objects.create(
            title="تاریخ محرمانه", status="published", access_policy="confidential", language="fa",
        )

    def auth(self, user=None):
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user or self.user).access_token}"
        )

    def test_guest_gets_401(self):
        self.assertEqual(self.client.get("/api/me/saved-searches/").status_code, 401)
        self.assertEqual(self.client.post("/api/me/saved-searches/", {}, format="json").status_code, 401)

    def test_owner_can_save_run_and_other_user_gets_404(self):
        self.auth()
        created = self.client.post(
            "/api/me/saved-searches/",
            {"name": "تاريخ", "query": {"search": "تاریخ", "language": "fa"}},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        duplicate = self.client.post(
            "/api/me/saved-searches/",
            {"name": "تاریخ", "query": {"search": "تاریخ"}},
            format="json",
        )
        self.assertEqual(duplicate.status_code, 400)
        search_id = created.data["id"]
        ran = self.client.get(f"/api/me/saved-searches/{search_id}/run/")
        self.assertEqual(ran.status_code, 200, ran.data)
        titles = [item["title"] for item in ran.data["results"]]
        self.assertEqual(titles, ["تاریخ معاصر"])
        self.assertNotIn("تاریخ محرمانه", titles)
        self.auth(self.other)
        self.assertEqual(self.client.get(f"/api/me/saved-searches/{search_id}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/me/saved-searches/{search_id}/run/").status_code, 404)
        self.assertEqual(self.client.delete(f"/api/me/saved-searches/{search_id}/").status_code, 404)
        self.assertTrue(SavedSearch.objects.filter(pk=search_id, user=self.user).exists())

    def test_empty_or_unknown_query_is_rejected(self):
        self.auth()
        empty = self.client.post(
            "/api/me/saved-searches/", {"name": "خالی", "query": {"ordering": "-created_at"}}, format="json",
        )
        self.assertEqual(empty.status_code, 400)
        unknown = self.client.post(
            "/api/me/saved-searches/", {"name": "بد", "query": {"search": "تاریخ", "page": 2}}, format="json",
        )
        self.assertEqual(unknown.status_code, 400)
        short = self.client.post(
            "/api/me/saved-searches/", {"name": "کوتاه", "query": {"search": "ت"}}, format="json",
        )
        self.assertEqual(short.status_code, 400)
