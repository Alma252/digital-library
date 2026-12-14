from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from .models import ActivityLog, Author, Category, Resource


class ResourceWriteTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        users = get_user_model().objects
        cls.librarian = users.create_user(
            username="librarian", email="librarian@example.com", role="librarian"
        )
        cls.admin = users.create_user(
            username="admin", email="admin@example.com", role="admin"
        )
        cls.reader = users.create_user(username="reader", email="reader@example.com")
        cls.resource = Resource.objects.create(
            title="Before", access_policy=Resource.AccessPolicy.PUBLIC
        )
        cls.list_url = reverse("resource-list")
        cls.detail_url = reverse("resource-detail", args=[cls.resource.pk])

    def setUp(self):
        self.client.force_authenticate(self.librarian)

    def patch_resource(self, payload):
        updated_at = Resource.objects.get(pk=self.resource.pk).updated_at.isoformat()
        return self.client.patch(
            self.detail_url, {"updated_at": updated_at, **payload}, format="json"
        )

    def test_title_only_creates_draft_owned_by_actor(self):
        response = self.client.post(self.list_url, {"title": "New"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["title"], "New")
        self.assertEqual(response.data["status"], Resource.Status.DRAFT)
        created = Resource.objects.get(pk=response.data["id"])
        self.assertEqual(created.created_by_id, self.librarian.pk)

    def test_guest_cannot_create_or_edit(self):
        self.assert_write_denied(None, 401)

    def test_regular_user_cannot_create_or_edit(self):
        self.assert_write_denied(self.reader, 403)

    def assert_write_denied(self, user, expected_status):
        self.client.force_authenticate(user)
        for method, url in ((self.client.post, self.list_url), (self.client.patch, self.detail_url)):
            with self.subTest(method=method.__name__):
                response = method(url, {"title": "Unauthorized write"}, format="json")
                self.assertEqual(response.status_code, expected_status)
        self.resource.refresh_from_db()
        self.assertEqual(self.resource.title, "Before")
        self.assertEqual(Resource.objects.count(), 1)

    def test_missing_or_blank_title_is_rejected(self):
        for payload in ({}, {"title": "   "}):
            with self.subTest(payload=payload):
                response = self.client.post(self.list_url, payload, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertIn("title", response.data["errors"])

    def test_server_controlled_fields_are_ignored_on_write(self):
        fields = {
            "status": "published",
            "created_by": self.reader.pk,
            "is_deleted": True,
            "cover_image": "/unused.png",
        }
        created = self.client.post(self.list_url, {"title": "New", **fields}, format="json")
        self.assertEqual(created.status_code, 201, created.data)

        url = reverse("resource-detail", args=[created.data["id"]])
        self.client.force_authenticate(self.admin)
        edited = self.client.patch(
            url, {"title": "Edited", "updated_at": created.data["updated_at"], **fields}, format="json"
        )
        self.assertEqual(edited.status_code, 200, edited.data)

        resource = Resource.objects.get(pk=created.data["id"])
        self.assertEqual(resource.title, "Edited")
        self.assertEqual(resource.status, Resource.Status.DRAFT)
        self.assertEqual(resource.created_by_id, self.librarian.pk)
        self.assertFalse(resource.is_deleted)
        self.assertEqual(resource.cover_image, "")

    def test_patch_replaces_author_and_category_and_returns_new_details(self):
        self.resource.authors.add(Author.objects.create(name="Old author"))
        self.resource.categories.add(Category.objects.create(name="Old category"))
        author = Author.objects.create(name="New author")
        category = Category.objects.create(name="New category")
        response = self.patch_resource({"title": "After", "author_ids": [author.pk], "category_ids": [category.pk]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["title"], "After")
        self.assertEqual(response.data["authors"], [{"id": author.pk, "name": author.name}])
        self.assertEqual(response.data["categories"], [{"id": category.pk, "name": category.name}])
        self.assertEqual(list(self.resource.authors.all()), [author])
        self.assertEqual(list(self.resource.categories.all()), [category])
        self.assertFalse(ActivityLog.objects.exists())

    def test_unknown_related_ids_are_reported_under_the_input_field(self):
        for field in ("author_ids", "category_ids"):
            for method in ("post", "patch"):
                with self.subTest(field=field, method=method):
                    payload = {"title": "New", field: [987654321]}
                    response = (
                        self.client.post(self.list_url, payload, format="json")
                        if method == "post" else self.patch_resource(payload)
                    )
                    self.assertEqual(response.status_code, 400)
                    self.assertIn(field, response.data["errors"])

    def test_deleted_resource_cannot_be_edited(self):
        self.resource.is_deleted = True
        self.resource.save(update_fields=["is_deleted"])
        response = self.client.patch(self.detail_url, {"title": "After"}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_put_is_not_allowed_and_librarian_cannot_delete(self):
        response = self.client.put(self.detail_url, {"title": "After"}, format="json")
        self.assertEqual(response.status_code, 405)
        response = self.client.delete(self.detail_url)
        self.assertEqual(response.status_code, 403)

    def test_access_policy_change_records_actor_result_time_and_change(self):
        payload = {"access_policy": Resource.AccessPolicy.RESTRICTED}
        response = self.patch_resource(payload)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["access_policy"], Resource.AccessPolicy.RESTRICTED)
        entry = ActivityLog.objects.get(action="resource.update_policy")
        self.assertEqual(entry.actor_id, self.librarian.pk)
        self.assertEqual(entry.result, ActivityLog.Result.SUCCESS)
        self.assertEqual(entry.target_type, "resource")
        self.assertEqual(entry.target_id, str(self.resource.pk))
        self.assertEqual(entry.note, "public → restricted")
        self.assertIsNotNone(entry.created_at)

        response = self.patch_resource(payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(ActivityLog.objects.filter(action=entry.action).count(), 1)

    def test_publication_year_outside_valid_range_is_rejected(self):
        for year in (0, 2201):
            with self.subTest(year=year):
                response = self.client.post(
                    self.list_url,
                    {"title": "New", "publication_year": year, "calendar": "gregorian"},
                    format="json",
                )
                self.assertEqual(response.status_code, 400)
                self.assertIn("publication_year", response.data["errors"])

    def test_year_requires_calendar_on_create_and_patch(self):
        response = self.client.post(
            self.list_url, {"title": "New", "publication_year": 1403}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("calendar", response.data["errors"])
        response = self.patch_resource({"publication_year": 1403})
        self.assertEqual(response.status_code, 400)
        self.assertIn("calendar", response.data["errors"])

    def test_patch_uses_saved_calendar_and_can_clear_both_fields(self):
        self.resource.calendar = Resource.Calendar.SHAMSI
        self.resource.save(update_fields=["calendar"])
        response = self.patch_resource({"publication_year": 1403})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["calendar"], "shamsi")
        self.assertEqual(response.data["publication_year"], 1403)

        response = self.patch_resource({"calendar": ""})
        self.assertEqual(response.status_code, 400)
        self.assertIn("calendar", response.data["errors"])

        response = self.patch_resource({"calendar": "", "publication_year": None})
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["publication_year"])
        self.assertEqual(response.data["calendar"], "")

    def test_lookup_and_nonblocking_warnings_match_normalized_title_and_isbn(self):
        match = Resource.objects.create(title="كتابِ تاریخ", isbn="۱۲۳-۴۵۶")
        Resource.objects.create(title="کتاب تاریخ", isbn="123456", is_deleted=True)
        url = reverse("resource-similar")
        response = self.client.get(url, {"title": "کتاب-تاریخ", "isbn": "123 456"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["title_matches"], [
            {"id": str(match.pk), "title": match.title, "status": "draft"},
        ])
        self.assertEqual(response.data["isbn_matches"], response.data["title_matches"])
        self.assertEqual(self.client.get(url, {"title": "کتاب تاریخ", "exclude": match.pk}).data, {
            "title_matches": [], "isbn_matches": [],
        })
        self.assertEqual(self.client.get(url).status_code, 400)
        self.assertIn("exclude", self.client.get(url, {"title": "کتاب", "exclude": "bad-id"}).data["errors"])

        created = self.client.post(self.list_url, {"title": "کتاب تاریخ", "isbn": "123456"}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(
            {warning["code"]: warning["resource_ids"] for warning in created.data["warnings"]},
            {"similar_title": [str(match.pk)], "similar_isbn": [str(match.pk)]},
        )
        edited = self.patch_resource({"title": "کتاب تاریخ"})
        self.assertEqual(edited.status_code, 200)
        self.assertEqual({warning["code"] for warning in edited.data["warnings"]}, {"similar_title"})

    def test_similarity_requires_a_librarian_or_admin_and_limits_matches(self):
        url = reverse("resource-similar")
        for _ in range(6):
            Resource.objects.create(title="عنوان مشابه")
        self.assertEqual(len(self.client.get(url, {"title": "عنوان مشابه"}).data["title_matches"]), 5)
        for user, expected in ((None, 401), (self.reader, 403)):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(url, {"title": "عنوان مشابه"}).status_code, expected)

    def test_patch_requires_timestamp_and_rejects_stale_writes(self):
        for payload in ({"title": "After"}, {"title": "After", "updated_at": "bad-date"}):
            rejected = self.client.patch(self.detail_url, payload, format="json")
            self.assertEqual(rejected.status_code, 400)
            self.assertIn("updated_at", rejected.data["errors"])

        original = self.client.get(self.detail_url).data["updated_at"]
        rival = self.patch_resource({"title": "Newer title"})
        self.assertEqual(rival.status_code, 200)
        stale = self.patch_resource({"title": "Stale title", "updated_at": original})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.data["code"], "edit_conflict")
        self.assertEqual(stale.data["current_updated_at"], rival.data["updated_at"])
        self.resource.refresh_from_db()
        self.assertEqual(self.resource.title, "Newer title")

    def test_archiving_also_invalidates_the_form_timestamp(self):
        self.resource.status = Resource.Status.PUBLISHED
        self.resource.save()
        old_version = self.client.get(self.detail_url).data["updated_at"]
        archived = self.client.post(reverse("resource-archive", args=[self.resource.pk]))
        self.assertEqual(archived.status_code, 200)
        stale = self.patch_resource({"title": "Stale title", "updated_at": old_version})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.data["current_updated_at"], archived.data["updated_at"])
