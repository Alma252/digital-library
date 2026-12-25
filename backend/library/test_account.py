from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from .models import Favorite, PersonalList, ReadingProgress, Resource, UsageEvent

User = get_user_model()


class AccountTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user("account-user", "account@example.com", "Str0ng-Pass-123")
        self.other = User.objects.create_user("account-other", "account-other@example.com", "Str0ng-Pass-123")
        self.public = Resource.objects.create(title="کتاب عمومی", status="published", access_policy="public")
        self.hidden = Resource.objects.create(title="کتاب محرمانه", status="published", access_policy="confidential")

    def auth(self, user=None):
        user = user or self.user
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")

    def test_guest_gets_401(self):
        for url in ("/api/me/favorites/", "/api/me/dashboard/", "/api/me/lists/", "/api/me/activity/"):
            self.assertEqual(self.client.get(url).status_code, 401)

    def test_favorite_hidden_resource_is_404_and_not_listed(self):
        self.auth()
        self.assertEqual(self.client.put(f"/api/me/favorites/{self.hidden.id}/").status_code, 404)
        self.assertEqual(self.client.put(f"/api/me/favorites/{self.public.id}/").status_code, 200)
        self.assertEqual(self.client.put(f"/api/me/favorites/{self.public.id}/").status_code, 200)
        self.assertEqual(Favorite.objects.filter(user=self.user).count(), 1)
        listed = self.client.get("/api/me/favorites/")
        self.assertEqual(listed.data["count"], 1)
        self.assertEqual(listed.data["results"][0]["title"], "کتاب عمومی")
        Favorite.objects.create(user=self.user, resource=self.hidden)
        listed = self.client.get("/api/me/favorites/")
        self.assertEqual(listed.data["count"], 1)
        self.assertEqual(self.client.get("/api/me/dashboard/").data["favorites_count"], 1)
        self.assertEqual(self.client.delete(f"/api/me/favorites/{self.public.id}/").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/me/favorites/{self.public.id}/").status_code, 204)

    def test_reading_status_is_chosen_by_user(self):
        self.auth()
        self.assertEqual(self.client.get("/api/me/reading/").status_code, 400)
        saved = self.client.put(
            f"/api/me/reading/{self.public.id}/", {"status": "reading"}, format="json",
        )
        self.assertEqual(saved.status_code, 200)
        moved = self.client.put(
            f"/api/me/reading/{self.public.id}/", {"status": "completed"}, format="json",
        )
        self.assertEqual(moved.data["status"], "completed")
        self.assertEqual(ReadingProgress.objects.filter(user=self.user).count(), 1)
        self.assertEqual(self.client.get("/api/me/reading/", {"status": "reading"}).data["count"], 0)
        self.assertEqual(self.client.get("/api/me/reading/", {"status": "completed"}).data["count"], 1)
        self.assertEqual(
            self.client.put(f"/api/me/reading/{self.hidden.id}/", {"status": "reading"}, format="json").status_code,
            404,
        )

    def test_personal_list_is_private_and_name_is_unique_after_normalize(self):
        self.auth()
        created = self.client.post("/api/me/lists/", {"name": "كتاب ها"}, format="json")
        self.assertEqual(created.status_code, 201)
        duplicate = self.client.post("/api/me/lists/", {"name": "کتاب ها"}, format="json")
        self.assertEqual(duplicate.status_code, 400)
        self.assertIn("name", duplicate.data["errors"])
        list_id = created.data["id"]
        self.assertEqual(self.client.put(f"/api/me/lists/{list_id}/resources/{self.public.id}/").status_code, 200)
        self.assertEqual(self.client.put(f"/api/me/lists/{list_id}/resources/{self.hidden.id}/").status_code, 404)
        self.auth(self.other)
        self.assertEqual(self.client.get(f"/api/me/lists/{list_id}/").status_code, 404)
        self.auth()
        detail = self.client.get(f"/api/me/lists/{list_id}/")
        self.assertEqual(detail.data["resources_count"], 1)
        self.assertEqual(self.client.delete(f"/api/me/lists/{list_id}/").status_code, 204)
        self.assertTrue(Resource.objects.filter(pk=self.public.pk).exists())

    def test_reads_are_separate_from_views_and_hidden_activity_is_omitted(self):
        now = timezone.now()
        UsageEvent.objects.create(resource=self.public, user=self.user, kind="read", success=True)
        UsageEvent.objects.create(resource=self.public, user=self.user, kind="download", success=True)
        UsageEvent.objects.create(resource=self.public, user=self.user, kind="page_view", success=True)
        UsageEvent.objects.create(resource=self.public, user=self.user, kind="read", success=False)
        old = UsageEvent.objects.create(resource=self.public, user=self.user, kind="read", success=True)
        UsageEvent.objects.filter(pk=old.pk).update(created_at=now - timedelta(days=8))
        UsageEvent.objects.create(resource=self.hidden, user=self.user, kind="read", success=True)
        UsageEvent.objects.create(resource=self.public, user=self.other, kind="read", success=True)
        self.auth()
        dashboard = self.client.get("/api/me/dashboard/").data
        self.assertEqual(dashboard["reads_this_week"], 1)
        stats = self.client.get("/api/me/stats/reads/").data["days"]
        self.assertEqual(len(stats), 7)
        self.assertEqual(sum(day["reads"] for day in stats), 1)
        activity = self.client.get("/api/me/activity/")
        kinds = [item["kind"] for item in activity.data["results"]]
        self.assertEqual(activity.data["count"], 4)
        self.assertEqual(set(kinds), {"read", "download", "page_view"})
        titles = {item["resource"]["title"] for item in activity.data["results"]}
        self.assertEqual(titles, {"کتاب عمومی"})
