from rest_framework.test import APIClient, APITestCase

from users.models import User

from .access import AccessContext
from .models import (
    ActivityLog,
    Category,
    FileVersion,
    LibrarianScope,
    Resource,
    ResourceFile,
)

PASSWORD = "Str0ng-Pass-123"
P = Resource.AccessPolicy


def make_resource(title, *, status=Resource.Status.DRAFT, policy=P.PUBLIC,
                  created_by=None, categories=()):
    resource = Resource.objects.create(
        title=title, status=status, access_policy=policy, created_by=created_by
    )
    for category in categories:
        resource.categories.add(category)
    return resource


def add_current_file(resource):
    resource_file = ResourceFile.objects.create(resource=resource, file_type="pdf")
    FileVersion.objects.create(
        file=resource_file,
        stored_path="files/test.pdf",
        original_name="test.pdf",
        size=10,
        sha256="a" * 64,
        is_current=True,
    )
    return resource_file


class ScopeTestBase(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user("s_admin", "s_admin@example.com", PASSWORD, role="admin")
        self.librarian = User.objects.create_user("s_lib", "s_lib@example.com", PASSWORD, role="librarian")
        self.other_librarian = User.objects.create_user(
            "s_lib2", "s_lib2@example.com", PASSWORD, role="librarian"
        )
        self.reader = User.objects.create_user("s_reader", "s_reader@example.com", PASSWORD)
        self.history = Category.objects.create(name="تاریخ")
        self.history_child = Category.objects.create(name="تاریخ معاصر", parent=self.history)
        self.geography = Category.objects.create(name="جغرافیا")

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def put_scope(self, user, restricted=True, categories=(), actor=None):
        data = {"restricted": restricted}
        if categories is not None:
            data["category_ids"] = [category.pk for category in categories]
        return self.as_user(actor or self.admin).put(
            f"/api/users/{user.pk}/scope/", data, format="json"
        )

    def patch_resource(self, client, resource, data):
        resource.refresh_from_db()
        return client.patch(
            f"/api/resources/{resource.pk}/",
            {"updated_at": resource.updated_at.isoformat(), **data},
            format="json",
        )


class ScopeApiTests(ScopeTestBase):
    def test_default_is_unrestricted(self):
        response = self.as_user(self.admin).get(f"/api/users/{self.librarian.pk}/scope/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"restricted": False, "categories": []})
        self.assertFalse(LibrarianScope.objects.exists())

    def test_admin_sets_and_reads_scope(self):
        response = self.put_scope(self.librarian, categories=[self.history, self.geography])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["restricted"])
        self.assertEqual(
            response.data["categories"],
            sorted(
                [{"id": self.history.pk, "name": "تاریخ"}, {"id": self.geography.pk, "name": "جغرافیا"}],
                key=lambda item: item["name"],
            ),
        )
        self.assertEqual(
            self.as_user(self.admin).get(f"/api/users/{self.librarian.pk}/scope/").data,
            response.data,
        )
        self.assertEqual(
            set(LibrarianScope.objects.get(user=self.librarian).categories.values_list("pk", flat=True)),
            {self.history.pk, self.geography.pk},
        )

    def test_only_admin_can_use_scope_endpoints(self):
        url = f"/api/users/{self.librarian.pk}/scope/"
        body = {"restricted": True, "category_ids": []}
        for user, expected in ((None, 401), (self.librarian, 403), (self.reader, 403)):
            client = APIClient()
            client.force_authenticate(user)
            with self.subTest(user=getattr(user, "username", "guest")):
                self.assertEqual(client.get(url).status_code, expected)
                self.assertEqual(client.put(url, body, format="json").status_code, expected)

    def test_scope_is_only_for_librarian_role(self):
        for target in (self.admin, self.reader):
            with self.subTest(target=target.username):
                get_response = self.as_user(self.admin).get(f"/api/users/{target.pk}/scope/")
                put_response = self.put_scope(target, categories=[self.history])
                for response in (get_response, put_response):
                    self.assertEqual(response.status_code, 400)
                    self.assertIn("non_field_errors", response.data["errors"])

    def test_unknown_user_is_404(self):
        self.assertEqual(
            self.as_user(self.admin).get("/api/users/999999/scope/").status_code, 404
        )
        self.assertEqual(
            self.as_user(self.admin).put(
                "/api/users/999999/scope/", {"restricted": True}, format="json"
            ).status_code,
            404,
        )

    def test_restricted_false_clears_categories(self):
        self.put_scope(self.librarian, categories=[self.history])
        self.assertTrue(LibrarianScope.objects.filter(user=self.librarian).exists())
        response = self.put_scope(self.librarian, restricted=False, categories=None)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"restricted": False, "categories": []})
        self.assertFalse(LibrarianScope.objects.filter(user=self.librarian).exists())

    def test_restricted_true_with_empty_list_is_allowed(self):
        response = self.put_scope(self.librarian, categories=[])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"restricted": True, "categories": []})
        self.assertTrue(LibrarianScope.objects.filter(user=self.librarian).exists())

    def test_unknown_category_is_rejected_under_category_ids(self):
        response = self.put_scope(self.librarian, categories=[self.history])
        bad = self.as_user(self.admin).put(
            f"/api/users/{self.librarian.pk}/scope/",
            {"restricted": True, "category_ids": [self.history.pk, 999999]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(bad.status_code, 400)
        self.assertIn("category_ids", bad.data["errors"])

    def test_invalid_body_is_rejected(self):
        url = f"/api/users/{self.librarian.pk}/scope/"
        for body in ({}, {"restricted": "maybe"}, {"restricted": True, "category_ids": ["x"]}):
            with self.subTest(body=body):
                response = self.as_user(self.admin).put(url, body, format="json")
                self.assertEqual(response.status_code, 400)

    def test_scope_update_logged_only_when_changed_and_without_category_names(self):
        self.put_scope(self.librarian, categories=[self.history])
        logs = ActivityLog.objects.filter(action="user.scope_update", result="success")
        self.assertEqual(logs.count(), 1)
        log = logs.get()
        self.assertEqual(log.actor, self.admin)
        self.assertEqual(log.target_type, "user")
        self.assertEqual(log.target_id, str(self.librarian.pk))
        self.assertIn("1", log.note)
        self.assertNotIn(self.history.name, log.note)

        self.put_scope(self.librarian, categories=[self.history])
        self.assertEqual(logs.count(), 1)

        self.put_scope(self.librarian, restricted=False)
        self.assertEqual(logs.count(), 2)
        self.assertIn("0", logs.order_by("-id").first().note)

    def test_failed_attempts_are_logged(self):
        self.put_scope(self.reader, categories=[self.history])
        self.as_user(self.admin).put(
            f"/api/users/{self.librarian.pk}/scope/",
            {"restricted": True, "category_ids": [999999]},
            format="json",
        )
        failures = ActivityLog.objects.filter(action="user.scope_update", result="failure")
        self.assertEqual(failures.count(), 2)
        for log in failures:
            self.assertNotIn(self.history.name, log.note)

    def test_user_list_includes_scope_restricted(self):
        self.put_scope(self.librarian, categories=[self.history])
        response = self.as_user(self.admin).get("/api/users/", {"page_size": 50})
        self.assertEqual(response.status_code, 200)
        rows = {item["username"]: item for item in response.data["results"]}
        self.assertTrue(rows["s_lib"]["scope_restricted"])
        self.assertFalse(rows["s_lib2"]["scope_restricted"])
        self.assertIsNone(rows["s_admin"]["scope_restricted"])
        self.assertIsNone(rows["s_reader"]["scope_restricted"])

    def test_scope_is_deleted_when_role_changes(self):
        self.put_scope(self.librarian, categories=[self.history])
        self.assertEqual(
            self.as_user(self.admin).patch(
                f"/api/users/{self.librarian.pk}/", {"role": "user"}, format="json"
            ).status_code,
            200,
        )
        self.assertFalse(LibrarianScope.objects.filter(user=self.librarian).exists())

    def test_new_scope_applies_on_the_very_next_request(self):
        resource = make_resource(
            "منتشرشده", status=Resource.Status.PUBLISHED, created_by=self.other_librarian,
            categories=[self.history],
        )
        client = self.as_user(self.librarian)
        self.assertEqual(self.patch_resource(client, resource, {"title": "الف"}).status_code, 200)

        self.put_scope(self.librarian, categories=[self.geography])
        self.assertEqual(self.patch_resource(client, resource, {"title": "ب"}).status_code, 403)
        resource.refresh_from_db()
        self.assertEqual(resource.title, "الف")

        self.put_scope(self.librarian, categories=[self.history])
        self.assertEqual(self.patch_resource(client, resource, {"title": "ج"}).status_code, 200)


class ScopeAccessTests(ScopeTestBase):
    def test_context_can_manage_creator_and_descendant_categories(self):
        self.put_scope(self.librarian, categories=[self.history])
        ctx = AccessContext(self.librarian)
        self.assertFalse(ctx.is_staff)
        self.assertTrue(ctx.is_scoped)

        own = make_resource("خود", created_by=self.librarian, categories=[self.geography])
        descendant = make_resource("فرزند", created_by=self.other_librarian, categories=[self.history_child])
        outside = make_resource("بیرون", created_by=self.other_librarian, categories=[self.geography])
        published = make_resource(
            "عمومی بیرون", status=Resource.Status.PUBLISHED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        self.assertTrue(ctx.can_manage(own))
        self.assertTrue(ctx.can_manage(descendant))
        self.assertFalse(ctx.can_manage(outside))
        self.assertTrue(ctx.can_see(descendant))
        self.assertFalse(ctx.can_see(outside))
        self.assertTrue(ctx.can_see(published))
        self.assertFalse(ctx.can_manage(published))

    def test_list_is_union_of_manageable_and_visible_published(self):
        in_draft = make_resource("پیش‌نویس محدوده", created_by=self.other_librarian, categories=[self.history])
        own_draft = make_resource("پیش‌نویس خودم", created_by=self.librarian)
        out_draft = make_resource("پیش‌نویس بیرون", created_by=self.other_librarian, categories=[self.geography])
        out_public = make_resource(
            "منتشرشده عمومی", status=Resource.Status.PUBLISHED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        out_restricted = make_resource(
            "منتشرشده اختصاصی", status=Resource.Status.PUBLISHED, policy=P.RESTRICTED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        self.put_scope(self.librarian, categories=[self.history])
        response = self.as_user(self.librarian).get("/api/resources/", {"page_size": 50})
        self.assertEqual(response.status_code, 200)
        ids = {item["id"] for item in response.data["results"]}
        self.assertEqual(response.data["count"], 3)
        self.assertEqual(ids, {str(r.pk) for r in (in_draft, own_draft, out_public)})
        self.assertNotIn(str(out_draft.pk), ids)
        self.assertNotIn(str(out_restricted.pk), ids)

    def test_panel_returns_only_manageable_resources(self):
        in_draft = make_resource("پیش‌نویس محدوده", created_by=self.other_librarian, categories=[self.history])
        own_draft = make_resource("پیش‌نویس خودم", created_by=self.librarian)
        out_draft = make_resource("پیش‌نویس بیرون", created_by=self.other_librarian, categories=[self.geography])
        out_public = make_resource(
            "منتشرشده عمومی", status=Resource.Status.PUBLISHED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        self.put_scope(self.librarian, categories=[self.history])
        response = self.as_user(self.librarian).get("/api/panel/resources/", {"page_size": 50})
        self.assertEqual(response.status_code, 200)
        ids = {item["id"] for item in response.data["results"]}
        self.assertEqual(ids, {str(in_draft.pk), str(own_draft.pk)})
        self.assertEqual(response.data["count"], 2)
        self.assertNotIn(str(out_draft.pk), ids)
        self.assertNotIn(str(out_public.pk), ids)

    def test_out_of_scope_draft_is_404_and_visible_published_write_is_403(self):
        out_draft = make_resource("پیش‌نویس بیرون", created_by=self.other_librarian, categories=[self.geography])
        out_public = make_resource(
            "منتشرشده عمومی", status=Resource.Status.PUBLISHED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        add_current_file(out_draft)
        self.put_scope(self.librarian, categories=[self.history])
        client = self.as_user(self.librarian)

        self.assertEqual(client.get(f"/api/resources/{out_draft.pk}/").status_code, 404)
        self.assertEqual(client.get(f"/api/resources/{out_public.pk}/").status_code, 200)
        self.assertEqual(self.patch_resource(client, out_draft, {"title": "تغییر"}).status_code, 404)
        self.assertEqual(self.patch_resource(client, out_public, {"title": "تغییر"}).status_code, 403)
        self.assertEqual(client.post(f"/api/resources/{out_draft.pk}/publish/").status_code, 404)
        self.assertEqual(client.post(f"/api/resources/{out_public.pk}/archive/").status_code, 403)
        self.assertEqual(client.post(f"/api/resources/{out_draft.pk}/files/").status_code, 404)
        self.assertEqual(client.post(f"/api/resources/{out_public.pk}/files/").status_code, 403)
        file_version = FileVersion.objects.get(file__resource=out_draft)
        self.assertEqual(
            client.post(f"/api/resources/{out_draft.pk}/files/{file_version.file_id}/extract/").status_code, 404
        )
        self.assertEqual(
            client.post(f"/api/resources/{out_public.pk}/files/1/extract/").status_code, 403
        )
        out_public.refresh_from_db()
        self.assertEqual(out_public.title, "منتشرشده عمومی")
        self.assertEqual(out_public.status, Resource.Status.PUBLISHED)

    def test_in_scope_resource_can_be_edited_published_and_archived(self):
        resource = make_resource(
            "در محدوده", created_by=self.other_librarian, categories=[self.history], policy=P.PUBLIC
        )
        add_current_file(resource)
        self.put_scope(self.librarian, categories=[self.history])
        client = self.as_user(self.librarian)

        self.assertEqual(self.patch_resource(client, resource, {"title": "ویرایش"}).status_code, 200)
        self.assertEqual(client.post(f"/api/resources/{resource.pk}/publish/").status_code, 200)
        self.assertEqual(client.post(f"/api/resources/{resource.pk}/archive/").status_code, 200)
        self.assertEqual(self.patch_resource(client, resource, {"title": "باز هم ویرایش"}).status_code, 200)
        self.assertEqual(client.delete(f"/api/resources/{resource.pk}/").status_code, 403)

    def test_create_and_edit_category_scope_restrictions(self):
        self.put_scope(self.librarian, categories=[self.history])
        client = self.as_user(self.librarian)

        rejected = client.post(
            "/api/resources/", {"title": "بیرون", "category_ids": [self.geography.pk]}, format="json"
        )
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("category_ids", rejected.data["errors"])
        self.assertFalse(Resource.objects.filter(title="بیرون").exists())

        created = client.post(
            "/api/resources/", {"title": "داخل", "category_ids": [self.history_child.pk]}, format="json"
        )
        self.assertEqual(created.status_code, 201, created.data)
        own = Resource.objects.get(pk=created.data["id"])

        self.assertEqual(
            self.patch_resource(client, own, {"category_ids": [self.geography.pk]}).status_code, 400
        )
        self.assertEqual(
            self.patch_resource(client, own, {"category_ids": [self.history.pk]}).status_code, 200
        )
        self.assertEqual(self.patch_resource(client, own, {"category_ids": []}).status_code, 200)

        in_scope = make_resource(
            "در محدوده", created_by=self.other_librarian, categories=[self.history]
        )
        changed = self.patch_resource(client, in_scope, {"category_ids": [self.geography.pk]})
        self.assertEqual(changed.status_code, 400)
        self.assertIn("category_ids", changed.data["errors"])
        emptied = self.patch_resource(client, in_scope, {"category_ids": []})
        self.assertEqual(emptied.status_code, 400)
        self.assertIn("category_ids", emptied.data["errors"])
        self.assertEqual(list(in_scope.categories.all()), [self.history])

    def test_category_used_by_scope_cannot_be_deleted(self):
        art = Category.objects.create(name="هنر")
        self.put_scope(self.librarian, categories=[art])
        response = self.as_user(self.admin).delete(f"/api/panel/categories/{art.pk}/")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "in_use")
        self.assertEqual(response.data["usage"]["librarians"], 1)

        self.put_scope(self.librarian, restricted=False)
        self.assertEqual(
            self.as_user(self.admin).delete(f"/api/panel/categories/{art.pk}/").status_code, 204
        )

    def test_search_and_accessible_filter_hide_out_of_scope_drafts(self):
        in_scope = make_resource(
            "کتاب ویژه", created_by=self.other_librarian, categories=[self.history]
        )
        out_scope = make_resource(
            "کتاب ویژه", created_by=self.other_librarian, categories=[self.geography]
        )
        out_public = make_resource(
            "کتاب ویژه", status=Resource.Status.PUBLISHED,
            created_by=self.other_librarian, categories=[self.geography],
        )
        self.put_scope(self.librarian, categories=[self.history])
        client = self.as_user(self.librarian)

        response = client.get("/api/resources/", {"search": "کتاب ویژه", "page_size": 50})
        self.assertEqual(response.status_code, 200, response.data)
        ids = {item["id"] for item in response.data["results"]}
        self.assertEqual(ids, {str(in_scope.pk), str(out_public.pk)})
        self.assertNotIn(str(out_scope.pk), ids)

        response = client.get("/api/resources/", {"accessible": "true", "page_size": 50})
        self.assertEqual(response.status_code, 200, response.data)
        ids = {item["id"] for item in response.data["results"]}
        self.assertEqual(ids, {str(in_scope.pk), str(out_public.pk)})

    def test_similar_titles_do_not_reveal_out_of_scope_drafts(self):
        out_scope = make_resource(
            "عنوان پنهان یکتا", created_by=self.other_librarian, categories=[self.geography]
        )
        self.put_scope(self.librarian, categories=[self.history])
        url = "/api/resources/similar/"
        scoped = self.as_user(self.librarian).get(url, {"title": out_scope.title})
        self.assertEqual(scoped.status_code, 200)
        self.assertEqual(scoped.data["title_matches"], [])
        admin = self.as_user(self.admin).get(url, {"title": out_scope.title})
        self.assertEqual(admin.data["title_matches"], [
            {"id": str(out_scope.pk), "title": out_scope.title, "status": out_scope.status},
        ])
