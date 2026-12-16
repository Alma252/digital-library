from concurrent.futures import ThreadPoolExecutor

from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from users.models import User

from .models import AccessGrant, ActivityLog, Category, Plan, Resource, Tag

PASSWORD = "Str0ng-Pass-123"
CATS = "/api/panel/categories/"
TAGS = "/api/panel/tags/"
USAGE_KEYS = {"children", "resources", "plans", "grants", "librarians"}


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", PASSWORD, role=role)


def make_resource(title="کتاب", **fields):
    fields.setdefault("status", Resource.Status.PUBLISHED)
    fields.setdefault("access_policy", Resource.AccessPolicy.PUBLIC)
    return Resource.objects.create(title=title, **fields)


def make_cat(name, parent=None):
    return Category.objects.create(name=name, parent=parent)


class TaxonomyTestBase(APITestCase):
    def setUp(self):
        self.admin = make_user("t_admin", "admin")
        self.librarian = make_user("t_lib", "librarian")
        self.reader = make_user("t_reader", "user")
        self.client.force_authenticate(self.admin)

    def post(self, url, data):
        return self.client.post(url, data, format="json")

    def patch(self, url, data):
        return self.client.patch(url, data, format="json")

    def logs(self, action, result=None):
        queryset = ActivityLog.objects.filter(action=action)
        return queryset.filter(result=result) if result else queryset


class CategoryCreateTests(TaxonomyTestBase):
    def test_admin_creates_root_and_child(self):
        root = self.post(CATS, {"name": "تاریخ"})
        self.assertEqual(root.status_code, 201)
        self.assertEqual(root.data, {
            "id": root.data["id"], "name": "تاریخ", "parent": None,
            "children_count": 0, "resources_count": 0,
        })
        child = self.post(CATS, {"name": "تاریخ معاصر", "parent_id": root.data["id"]})
        self.assertEqual(child.status_code, 201)
        self.assertEqual(child.data["parent"], {"id": root.data["id"], "name": "تاریخ"})
        items = {i["name"]: i for i in self.client.get(CATS).data["results"]}
        self.assertEqual(items["تاریخ"]["children_count"], 1)

    def test_name_is_trimmed(self):
        self.assertEqual(self.post(CATS, {"name": "  تاریخ  "}).data["name"], "تاریخ")

    def test_invalid_names_are_rejected_under_name(self):
        for data in ({}, {"name": ""}, {"name": "   "}, {"name": "x" * 101}, {"name": "\u200c"}):
            with self.subTest(data=data):
                response = self.post(CATS, data)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn("name", response.data["errors"])
        self.assertEqual(Category.objects.count(), 0)

    def test_duplicate_names_are_rejected_after_persian_normalization(self):
        self.post(CATS, {"name": "کتاب"})
        for name in ("کتاب", "كتاب", " کتاب ", "ک‌تاب"):
            with self.subTest(name=name):
                response = self.post(CATS, {"name": name})
                self.assertEqual(response.status_code, 400)
                self.assertIn("name", response.data["errors"])
        self.assertEqual(Category.objects.count(), 1)

    def test_create_is_logged_with_success_and_failure(self):
        self.post(CATS, {"name": "تاریخ"})
        self.post(CATS, {"name": ""})
        success = self.logs("category.create", "success").get()
        self.assertEqual(success.actor, self.admin)
        self.assertEqual(success.target_type, "category")
        failure = self.logs("category.create", "failure").get()
        self.assertIn("name", failure.note)


class CategoryTreeTests(TaxonomyTestBase):
    def test_parent_must_exist(self):
        for value in (999999, "abc"):
            with self.subTest(value=value):
                response = self.post(CATS, {"name": "الف", "parent_id": value})
                self.assertEqual(response.status_code, 400)
                self.assertIn("parent_id", response.data["errors"])

    def test_depth_is_limited_to_three_levels_on_create(self):
        a = make_cat("a")
        b = make_cat("b", a)
        c = make_cat("c", b)
        too_deep = self.post(CATS, {"name": "d", "parent_id": c.pk})
        self.assertEqual(too_deep.status_code, 400)
        self.assertIn("parent_id", too_deep.data["errors"])
        self.assertEqual(self.post(CATS, {"name": "d2", "parent_id": b.pk}).status_code, 201)

    def test_parent_cannot_be_itself_or_a_descendant(self):
        a = make_cat("a")
        b = make_cat("b", a)
        c = make_cat("c", b)
        for parent in (a, c):
            with self.subTest(parent=parent.name):
                response = self.patch(f"{CATS}{a.pk}/", {"parent_id": parent.pk})
                self.assertEqual(response.status_code, 400)
                self.assertIn("parent_id", response.data["errors"])
        a.refresh_from_db()
        self.assertIsNone(a.parent_id)

    def test_moving_a_subtree_respects_the_depth_limit(self):
        x = make_cat("x")
        y = make_cat("y", x)                      # زیردرخت x دو سطح دارد
        z = make_cat("z")
        zz = make_cat("zz", z)
        make_cat("zzz", zz)
        too_deep = self.patch(f"{CATS}{x.pk}/", {"parent_id": zz.pk})   # 2 + 2 = 4
        self.assertEqual(too_deep.status_code, 400)
        self.assertIn("parent_id", too_deep.data["errors"])
        fits = self.patch(f"{CATS}{y.pk}/", {"parent_id": zz.pk})       # 2 + 1 = 3
        self.assertEqual(fits.status_code, 200)

    def test_parent_can_be_cleared(self):
        a = make_cat("a")
        b = make_cat("b", a)
        response = self.patch(f"{CATS}{b.pk}/", {"parent_id": None})
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["parent"])


class CategoryUpdateAndListTests(TaxonomyTestBase):
    def test_rename_is_logged_and_noop_is_not(self):
        category = make_cat("قدیمی")
        url = f"{CATS}{category.pk}/"
        response = self.patch(url, {"name": "جدید"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["name"], "جدید")
        log = self.logs("category.update", "success").get()
        self.assertIn("→", log.note)
        self.assertEqual(self.patch(url, {"name": "جدید"}).status_code, 200)
        self.assertEqual(self.patch(url, {}).status_code, 200)
        self.assertEqual(self.logs("category.update").count(), 1)

    def test_rename_to_an_existing_name_is_rejected_but_own_spelling_is_allowed(self):
        make_cat("کتاب")
        other = make_cat("مجله")
        response = self.patch(f"{CATS}{other.pk}/", {"name": "كتاب"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("name", response.data["errors"])
        self.assertTrue(self.logs("category.update", "failure").exists())
        self.assertEqual(self.patch(f"{CATS}{other.pk}/", {"name": "مجلهٔ"}).status_code, 200)

    def test_unknown_category_is_404(self):
        for pk in (999999, "abc"):
            with self.subTest(pk=pk):
                self.assertEqual(self.patch(f"{CATS}{pk}/", {"name": "x"}).status_code, 404)
                self.assertEqual(self.client.delete(f"{CATS}{pk}/").status_code, 404)

    def test_counts_only_live_resources_and_only_the_direct_category(self):
        parent = make_cat("p")
        child = make_cat("c", parent)
        r1 = make_resource("۱")
        r1.categories.add(parent)
        r2 = make_resource("۲", is_deleted=True)
        r2.categories.add(parent)
        r3 = make_resource("۳")
        r3.categories.add(child)
        r4 = make_resource("۴")
        r4.categories.add(parent, child)
        items = {i["name"]: i for i in self.client.get(CATS).data["results"]}
        self.assertEqual(items["p"]["resources_count"], 2)
        self.assertEqual(items["p"]["children_count"], 1)
        self.assertEqual(items["c"]["resources_count"], 2)

    def test_list_is_paginated_in_name_order_and_searchable(self):
        for i in range(12):
            make_cat(f"c{i:02d}")
        response = self.client.get(CATS)
        self.assertEqual(response.data["count"], 12)
        self.assertEqual(response.data["page_size"], 10)
        self.assertEqual(response.data["total_pages"], 2)
        names = [item["name"] for item in response.data["results"]]
        self.assertEqual(names, sorted(names))
        make_cat("کتاب")
        found = self.client.get(CATS, {"search": "كتاب"})
        self.assertEqual([i["name"] for i in found.data["results"]], ["کتاب"])
        self.assertEqual(self.client.get(CATS, {"search": "ناموجود"}).data["count"], 0)


class CategoryDeleteTests(TaxonomyTestBase):
    def test_unused_category_is_deleted(self):
        category = make_cat("بی‌استفاده")
        response = self.client.delete(f"{CATS}{category.pk}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Category.objects.filter(pk=category.pk).exists())
        self.assertEqual(self.logs("category.delete", "success").count(), 1)

    def assert_in_use(self, category, expected):
        response = self.client.delete(f"{CATS}{category.pk}/")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "in_use")
        self.assertEqual(set(response.data["usage"]), USAGE_KEYS)
        self.assertEqual(response.data["usage"], {
            "children": 0, "resources": 0, "plans": 0, "grants": 0, "librarians": 0, **expected,
        })
        self.assertTrue(Category.objects.filter(pk=category.pk).exists())

    def test_each_dependency_blocks_the_delete(self):
        parent = make_cat("با فرزند")
        make_cat("فرزند", parent)
        self.assert_in_use(parent, {"children": 1})

        with_resource = make_cat("با منبع")
        make_resource().categories.add(with_resource)
        self.assert_in_use(with_resource, {"resources": 1})

        with_plan = make_cat("با طرح")
        Plan.objects.create(name="طرح", duration_days=30).covered_categories.add(with_plan)
        self.assert_in_use(with_plan, {"plans": 1})

        with_grant = make_cat("با مجوز")
        AccessGrant.objects.create(user=self.reader, category=with_grant, operation="read")
        self.assert_in_use(with_grant, {"grants": 1})

        self.assertEqual(self.logs("category.delete", "failure").count(), 4)

    def test_deleted_resources_and_revoked_grants_do_not_block(self):
        category = make_cat("قدیمی")
        gone = make_resource("حذف‌شده", is_deleted=True)
        gone.categories.add(category)
        grant = AccessGrant.objects.create(
            user=self.reader, category=category, operation="read", revoked_at=timezone.now())
        response = self.client.delete(f"{CATS}{category.pk}/")
        self.assertEqual(response.status_code, 204)
        self.assertEqual(gone.categories.count(), 0)
        self.assertTrue(Resource.objects.filter(pk=gone.pk).exists())
        self.assertFalse(AccessGrant.objects.filter(pk=grant.pk).exists())


class TagPanelTests(TaxonomyTestBase):
    def test_admin_creates_renames_and_lists_tags(self):
        created = self.post(TAGS, {"name": "آموزشی"})
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.data, {"id": created.data["id"], "name": "آموزشی", "resources_count": 0})
        renamed = self.patch(f"{TAGS}{created.data['id']}/", {"name": "درسی"})
        self.assertEqual(renamed.data["name"], "درسی")
        self.assertEqual(self.logs("tag.create", "success").get().target_type, "tag")
        self.assertEqual(self.logs("tag.update", "success").count(), 1)
        self.assertEqual(self.client.get(TAGS).data["count"], 1)

    def test_duplicate_and_invalid_names_are_rejected(self):
        self.post(TAGS, {"name": "کتاب"})
        for data in ({"name": "كتاب"}, {"name": ""}, {"name": "x" * 101}, {}):
            with self.subTest(data=data):
                response = self.post(TAGS, data)
                self.assertEqual(response.status_code, 400)
                self.assertIn("name", response.data["errors"])
        self.assertEqual(Tag.objects.count(), 1)

    def test_resources_count_ignores_deleted_resources(self):
        tag = Tag.objects.create(name="برچسب")
        make_resource("۱").tags.add(tag)
        make_resource("۲", is_deleted=True).tags.add(tag)
        self.assertEqual(self.client.get(TAGS).data["results"][0]["resources_count"], 1)

    def test_deleting_a_tag_removes_its_links(self):
        tag = Tag.objects.create(name="موقت")
        resource = make_resource()
        resource.tags.add(tag)
        response = self.client.delete(f"{TAGS}{tag.pk}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Tag.objects.filter(pk=tag.pk).exists())
        self.assertEqual(resource.tags.count(), 0)
        self.assertIn("1", self.logs("tag.delete", "success").get().note)

    def test_unknown_tag_is_404(self):
        self.assertEqual(self.patch(f"{TAGS}999999/", {"name": "x"}).status_code, 404)
        self.assertEqual(self.client.delete(f"{TAGS}999999/").status_code, 404)


class TagLookupTests(TaxonomyTestBase):
    def test_public_list_is_a_plain_sorted_array(self):
        Tag.objects.create(name="ب")
        Tag.objects.create(name="الف")
        self.client.force_authenticate(None)
        response = self.client.get("/api/tags/")
        self.assertEqual(response.status_code, 200)
        self.assertIsInstance(response.data, list)
        self.assertEqual([t["name"] for t in response.data], ["الف", "ب"])
        self.assertEqual(set(response.data[0]), {"id", "name"})

    def test_search_is_normalized_and_the_list_is_limited_to_fifty(self):
        Tag.objects.create(name="کتاب")
        self.assertEqual([t["name"] for t in self.client.get("/api/tags/", {"search": "كتاب"}).data], ["کتاب"])
        self.assertEqual(self.client.get("/api/tags/", {"search": "ناموجود"}).data, [])
        for i in range(55):
            Tag.objects.create(name=f"t{i:02d}")
        self.assertEqual(len(self.client.get("/api/tags/").data), 50)


class TaxonomyPermissionTests(TaxonomyTestBase):
    def test_only_admin_can_use_the_panel_endpoints(self):
        category = make_cat("الف")
        tag = Tag.objects.create(name="ب")
        calls = [
            ("get", CATS, None), ("post", CATS, {"name": "ج"}),
            ("patch", f"{CATS}{category.pk}/", {"name": "د"}), ("delete", f"{CATS}{category.pk}/", None),
            ("get", TAGS, None), ("post", TAGS, {"name": "ه"}),
            ("patch", f"{TAGS}{tag.pk}/", {"name": "و"}), ("delete", f"{TAGS}{tag.pk}/", None),
        ]
        for user, expected in [(None, 401), (self.librarian, 403), (self.reader, 403)]:
            self.client.force_authenticate(user)
            for method, url, data in calls:
                with self.subTest(user=getattr(user, "username", "guest"), method=method, url=url):
                    response = getattr(self.client, method)(url, data, format="json")
                    self.assertEqual(response.status_code, expected)
        self.assertEqual(Category.objects.count(), 1)
        self.assertEqual(Tag.objects.count(), 1)
        self.assertEqual(Category.objects.get().name, "الف")

    def test_put_is_not_allowed(self):
        category = make_cat("الف")
        self.assertEqual(
            self.client.put(f"{CATS}{category.pk}/", {"name": "ب"}, format="json").status_code, 405)


class ResourceTagIntegrationTests(TaxonomyTestBase):
    def setUp(self):
        super().setUp()
        self.t1 = Tag.objects.create(name="آموزشی")
        self.t2 = Tag.objects.create(name="تاریخی")
        self.client.force_authenticate(self.librarian)

    def patch_resource(self, resource_id, data):
        updated_at = self.client.get(f"/api/resources/{resource_id}/").data["updated_at"]
        return self.client.patch(
            f"/api/resources/{resource_id}/", {"updated_at": updated_at, **data}, format="json")

    def tag_ids(self, response):
        return [tag["id"] for tag in response.data["tags"]]

    def test_create_with_tags_returns_them_sorted_in_detail_and_list(self):
        created = self.post("/api/resources/", {"title": "کتاب نمونه", "tag_ids": [self.t2.pk, self.t1.pk]})
        self.assertEqual(created.status_code, 201)
        self.assertEqual(
            created.data["tags"],
            [{"id": self.t1.pk, "name": "آموزشی"}, {"id": self.t2.pk, "name": "تاریخی"}])
        listing = self.client.get("/api/resources/")
        self.assertEqual(self.tag_ids(type("R", (), {"data": listing.data["results"][0]})), [self.t1.pk, self.t2.pk])

    def test_unknown_tag_id_is_rejected_and_nothing_is_created(self):
        response = self.post("/api/resources/", {"title": "کتاب", "tag_ids": [999999]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("tag_ids", response.data["errors"])
        self.assertEqual(Resource.objects.count(), 0)

    def test_patch_replaces_keeps_and_clears_tags(self):
        resource = self.post("/api/resources/", {"title": "کتاب", "tag_ids": [self.t1.pk]}).data
        replaced = self.patch_resource(resource["id"], {"tag_ids": [self.t2.pk]})
        self.assertEqual(replaced.status_code, 200)
        self.assertEqual(self.tag_ids(replaced), [self.t2.pk])
        kept = self.patch_resource(resource["id"], {"title": "عنوان جدید"})
        self.assertEqual(self.tag_ids(kept), [self.t2.pk])
        cleared = self.patch_resource(resource["id"], {"tag_ids": []})
        self.assertEqual(cleared.data["tags"], [])

    def test_deleting_a_tag_removes_it_from_resource_responses(self):
        resource = self.post("/api/resources/", {"title": "کتاب", "tag_ids": [self.t1.pk]}).data
        self.client.force_authenticate(self.admin)
        self.client.delete(f"{TAGS}{self.t1.pk}/")
        self.assertEqual(self.client.get(f"/api/resources/{resource['id']}/").data["tags"], [])

    def test_tag_filter_is_or_without_duplicates_and_validates_ids(self):
        only_t1 = make_resource("فقط اول")
        only_t1.tags.add(self.t1)
        both = make_resource("هر دو")
        both.tags.add(self.t1, self.t2)
        none = make_resource("بی‌برچسب")
        self.client.force_authenticate(None)

        def titles(query):
            response = self.client.get("/api/resources/", query)
            self.assertEqual(response.status_code, 200, response.data)
            return sorted(item["title"] for item in response.data["results"])

        self.assertEqual(titles({"tag": self.t2.pk}), ["هر دو"])
        self.assertEqual(titles({"tag": [self.t1.pk, self.t2.pk]}), ["فقط اول", "هر دو"])
        self.assertNotIn(none.title, titles({"tag": [self.t1.pk, self.t2.pk]}))
        bad = self.client.get("/api/resources/", {"tag": "abc"})
        self.assertEqual(bad.status_code, 400)
        self.assertIn("tag", bad.data["errors"])

    def test_tag_filter_works_in_the_panel_list(self):
        tagged = make_resource("برچسب‌دار", status=Resource.Status.DRAFT)
        tagged.tags.add(self.t1)
        make_resource("بی‌برچسب", status=Resource.Status.DRAFT)
        response = self.client.get("/api/panel/resources/", {"tag": self.t1.pk})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([item["title"] for item in response.data["results"]], ["برچسب‌دار"])


class ConcurrentTaxonomyTests(APITransactionTestCase):
    def test_two_identical_creates_make_exactly_one_category(self):
        admin = make_user("c_admin", "admin")

        def create_once(_):
            try:
                client = APIClient()
                client.force_authenticate(admin)
                return client.post(CATS, {"name": "همزمان"}, format="json").status_code
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(create_once, range(2)))
        self.assertEqual(sorted(results), [201, 400])
        self.assertEqual(Category.objects.count(), 1)
