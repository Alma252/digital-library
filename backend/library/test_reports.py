import hashlib
import tempfile
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from pathlib import Path
from unittest.mock import patch

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from users.models import User

from .models import FileVersion, Plan, Resource, ResourceFile, Subscription, UsageEvent

P = Resource.AccessPolicy
S = Resource.Status
PV, RD, DL = UsageEvent.Kind.PAGE_VIEW, UsageEvent.Kind.READ, UsageEvent.Kind.DOWNLOAD
PASSWORD = "Str0ng-Pass-123"
OVERVIEW = "/api/reports/overview/"
TOP = "/api/reports/top-resources/"
PDF = b"%PDF-1.4\nreport test file\n%%EOF\n"
USAGE_KEYS = {"page_views", "reads", "downloads", "failed_reads", "failed_downloads", "active_users"}


def utc(year, month, day, hour=0, minute=0, second=0):
    return datetime(year, month, day, hour, minute, second, tzinfo=dt_timezone.utc)


def parse_iso(value):
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt_timezone.utc)


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", PASSWORD, role=role)


class ReportBase(APITestCase):
    def setUp(self):
        self.admin = make_user("r_admin", "admin")
        self.librarian = make_user("r_lib", "librarian")
        self.reader = make_user("r_reader", "user")
        self.inactive = make_user("r_inactive", "user")
        User.objects.filter(pk=self.inactive.pk).update(is_active=False)
        self.root = User.objects.create_superuser("r_root", "r_root@example.com", PASSWORD)

    def client_for(self, user):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        return client

    def make_resource(self, title, status=S.PUBLISHED, policy=P.PUBLIC, **fields):
        return Resource.objects.create(title=title, status=status, access_policy=policy, **fields)

    def event(self, resource, kind, user=None, success=True, when=None):
        created = UsageEvent.objects.create(resource=resource, user=user, kind=kind, success=success)
        if when is not None:
            UsageEvent.objects.filter(pk=created.pk).update(created_at=when)
        return created

    def overview(self, **query):
        response = self.client_for(self.admin).get(OVERVIEW, query)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def top(self, metric, **query):
        response = self.client_for(self.admin).get(TOP, {"metric": metric, **query})
        self.assertEqual(response.status_code, 200, response.data)
        return response.data


class PageViewTests(ReportBase):
    def views(self):
        return UsageEvent.objects.filter(kind=PV)

    def test_successful_detail_creates_a_page_view_for_guest_and_for_every_role(self):
        resource = self.make_resource("عمومی")
        url = f"/api/resources/{resource.pk}/"
        self.assertEqual(self.client.get(url).status_code, 200)
        guest_event = self.views().get()
        self.assertEqual((guest_event.resource, guest_event.user, guest_event.success), (resource, None, True))
        for user in (self.reader, self.librarian, self.admin):
            self.assertEqual(self.client_for(user).get(url).status_code, 200)
        self.assertEqual(
            set(self.views().exclude(user=None).values_list("user__username", flat=True)),
            {"r_reader", "r_lib", "r_admin"})
        self.assertEqual(self.views().count(), 4)

    def test_every_view_is_counted_including_repeats(self):
        resource = self.make_resource("تکراری")
        for _ in range(3):
            self.client_for(self.reader).get(f"/api/resources/{resource.pk}/")
        self.assertEqual(self.views().count(), 3)

    def test_rejected_or_unknown_views_create_no_event(self):
        draft = self.make_resource("پیش‌نویس", status=S.DRAFT)
        secret = self.make_resource("محرمانه", policy=P.CONFIDENTIAL)
        gone = self.make_resource("حذف‌شده", is_deleted=True)
        for resource, user in ((draft, None), (secret, self.reader), (gone, self.admin)):
            self.assertEqual(
                self.client_for(user).get(f"/api/resources/{resource.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/resources/{uuid.uuid4()}/").status_code, 404)
        self.assertEqual(self.client.get("/api/resources/not-a-uuid/").status_code, 404)
        self.assertEqual(self.views().count(), 0)

    def test_lists_head_and_invalid_tokens_create_no_event(self):
        resource = self.make_resource("عمومی")
        self.client.get("/api/resources/")
        self.client_for(self.admin).get("/api/panel/resources/")
        self.client.head(f"/api/resources/{resource.pk}/")
        bad = APIClient()
        bad.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        self.assertEqual(bad.get(f"/api/resources/{resource.pk}/").status_code, 401)
        self.assertEqual(UsageEvent.objects.count(), 0)

    def test_other_actions_on_a_resource_are_not_page_views(self):
        resource = self.make_resource("منتشرشده")
        response = self.client_for(self.librarian).post(f"/api/resources/{resource.pk}/archive/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(UsageEvent.objects.count(), 0)

    def test_failure_to_record_does_not_block_the_response(self):
        resource = self.make_resource("عمومی")
        with patch("library.usage.UsageEvent.objects.create", side_effect=RuntimeError("db")):
            response = self.client.get(f"/api/resources/{resource.pk}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "عمومی")
        self.assertEqual(UsageEvent.objects.count(), 0)


class OverviewTests(ReportBase):
    def setUp(self):
        super().setUp()
        self.pub1 = self.make_resource("منتشر ۱")
        self.pub2 = self.make_resource("منتشر ۲")
        self.draft = self.make_resource("پیش‌نویس", status=S.DRAFT)
        self.archived = self.make_resource("بایگانی", status=S.ARCHIVED)
        self.gone = self.make_resource("حذف‌شده", is_deleted=True)
        for resource, when in (
            (self.pub1, utc(2026, 12, 9, 12)), (self.pub2, utc(2026, 12, 10, 12)),
            (self.draft, utc(2026, 11, 1)), (self.archived, utc(2026, 11, 2)),
            (self.gone, utc(2026, 12, 9)),
        ):
            Resource.objects.filter(pk=resource.pk).update(created_at=when)
        self.event(self.pub1, PV, None, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.gone, PV, self.admin, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.librarian, True, utc(2026, 12, 9, 0, 0, 0))
        self.event(self.pub1, RD, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, DL, None, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, DL, self.admin, False, utc(2026, 12, 9, 12))
        self.event(self.pub2, RD, self.inactive, False, utc(2026, 12, 9, 12))
        self.event(self.pub2, PV, self.librarian, True, utc(2026, 12, 10, 12))
        self.event(self.pub1, PV, None, True, utc(2026, 12, 10, 0, 0, 0))

    def test_shape_and_definitions(self):
        data = self.overview(**{"from": "2026-12-09", "to": "2026-12-09"})
        self.assertEqual(
            set(data), {"range", "resources", "users", "subscriptions", "usage", "definitions"})
        self.assertEqual(set(data["usage"]), USAGE_KEYS)
        self.assertEqual(set(data["definitions"]), USAGE_KEYS)
        for text in data["definitions"].values():
            self.assertTrue(text.strip())
        self.assertIn("به دریافت فایل ربطی ندارد", data["definitions"]["page_views"])
        self.assertIn("دیدن صفحه", data["definitions"]["downloads"])

    def test_usage_counts_for_one_day_and_never_mix_page_views_with_downloads(self):
        usage = self.overview(**{"from": "2026-12-09", "to": "2026-12-09"})["usage"]
        self.assertEqual(usage, {
            "page_views": 5, "reads": 1, "downloads": 1,
            "failed_reads": 1, "failed_downloads": 1, "active_users": 3,
        })

    def test_the_boundary_event_belongs_to_the_next_day(self):
        usage = self.overview(**{"from": "2026-12-10", "to": "2026-12-10"})["usage"]
        self.assertEqual(
            usage,
            {"page_views": 2, "reads": 0, "downloads": 0,
             "failed_reads": 0, "failed_downloads": 0, "active_users": 1})

    def test_wide_range_and_empty_range(self):
        wide = self.overview(**{"from": "2026-12-09", "to": "2026-12-10"})["usage"]
        self.assertEqual(wide["page_views"], 7)
        self.assertEqual(wide["active_users"], 3)
        empty = self.overview(**{"from": "2025-01-01", "to": "2025-01-31"})
        self.assertEqual(empty["usage"], {key: 0 for key in USAGE_KEYS})

    def test_failed_events_and_guests_do_not_count_as_active_users(self):
        usage = self.overview(**{"from": "2026-12-09", "to": "2026-12-09"})["usage"]
        self.assertEqual(usage["active_users"], 3)       # r_reader، r_admin، r_lib؛ نه r_inactive و نه مهمان

    def test_resources_and_users_are_current_state_not_range_state(self):
        for query in ({"from": "2025-01-01", "to": "2025-01-31"}, {"from": "2026-12-09", "to": "2026-12-09"}):
            data = self.overview(**query)
            self.assertEqual(data["resources"]["total"], 4)
            self.assertEqual(
                data["resources"]["by_status"], {"draft": 1, "published": 2, "archived": 1})
            self.assertEqual(data["users"], {
                "total": 5, "active": 4,
                "by_role": {"admin": 2, "librarian": 1, "user": 2},
            })

    def test_created_in_range_ignores_deleted_resources(self):
        one_day = self.overview(**{"from": "2026-12-09", "to": "2026-12-09"})
        self.assertEqual(one_day["resources"]["created_in_range"], 1)
        december = self.overview(**{"from": "2026-12-01", "to": "2026-12-31"})
        self.assertEqual(december["resources"]["created_in_range"], 2)

    def test_active_subscriptions_use_the_effective_status(self):
        plan = Plan.objects.create(name="طرح", duration_days=30)
        now = timezone.now()
        Subscription.objects.create(
            user=self.reader, plan=plan, status="active",
            start_date=now - timedelta(days=1), end_date=now + timedelta(days=10))
        Subscription.objects.create(
            user=self.librarian, plan=plan, status="active",
            start_date=now - timedelta(days=40), end_date=now - timedelta(days=10))
        Subscription.objects.create(
            user=self.admin, plan=plan, status="active",
            start_date=now + timedelta(days=1), end_date=now + timedelta(days=31))
        Subscription.objects.create(
            user=self.root, plan=plan, status="cancelled",
            start_date=now - timedelta(days=1), end_date=now + timedelta(days=10))
        self.assertEqual(self.overview()["subscriptions"], {"active_now": 1})

    def test_no_user_or_private_data_appears_in_the_report(self):
        response = self.client_for(self.admin).get(
            OVERVIEW, {"from": "2026-12-09", "to": "2026-12-09"})
        body = response.content.decode()
        for secret in ("r_reader", "r_admin", "r_lib", "r_inactive", "r_root", "@example.com"):
            self.assertNotIn(secret, body)


class TopResourcesTests(ReportBase):
    def setUp(self):
        super().setUp()
        self.pub1 = self.make_resource("منتشر ۱")
        self.pub2 = self.make_resource("منتشر ۲")
        self.draft = self.make_resource("پیش‌نویس", status=S.DRAFT)
        self.gone = self.make_resource("حذف‌شده", is_deleted=True)
        self.event(self.pub1, PV, None, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, self.librarian, True, utc(2026, 12, 9, 0))
        self.event(self.gone, PV, self.admin, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, PV, None, True, utc(2026, 12, 10, 0))
        self.event(self.pub2, PV, self.librarian, True, utc(2026, 12, 10, 12))
        self.event(self.pub1, RD, self.reader, True, utc(2026, 12, 9, 12))
        self.event(self.pub2, RD, self.reader, False, utc(2026, 12, 9, 12))
        self.event(self.pub1, DL, None, True, utc(2026, 12, 9, 12))
        self.event(self.pub1, DL, self.admin, False, utc(2026, 12, 9, 12))

    def pairs(self, data):
        return [(item["title"], item["count"]) for item in data["results"]]

    def test_page_view_ranking_excludes_deleted_resources_and_out_of_range_events(self):
        day = self.top("page_view", **{"from": "2026-12-09", "to": "2026-12-09"})
        self.assertEqual(self.pairs(day), [("منتشر ۱", 4)])
        both = self.top("page_view", **{"from": "2026-12-09", "to": "2026-12-10"})
        self.assertEqual(self.pairs(both), [("منتشر ۱", 5), ("منتشر ۲", 1)])

    def test_read_and_download_count_only_successful_events_of_their_own_kind(self):
        query = {"from": "2026-12-09", "to": "2026-12-09"}
        self.assertEqual(self.pairs(self.top("read", **query)), [("منتشر ۱", 1)])
        self.assertEqual(self.pairs(self.top("download", **query)), [("منتشر ۱", 1)])

    def test_item_shape_and_definitions_of_the_chosen_metric_only(self):
        data = self.top("download", **{"from": "2026-12-09", "to": "2026-12-09"})
        self.assertEqual(data["metric"], "download")
        self.assertEqual(data["range"], {"from": "2026-12-09T00:00:00Z", "to": "2026-12-09T23:59:59Z"})
        item = data["results"][0]
        self.assertEqual(set(item), {"id", "title", "status", "count"})
        self.assertEqual(item["id"], str(self.pub1.pk))
        self.assertEqual(item["status"], "published")
        self.assertEqual(set(data["definitions"]), {"downloads"})
        self.assertEqual(set(self.top("page_view")["definitions"]), {"page_views"})

    def test_ties_are_ordered_by_id_and_limit_is_applied(self):
        tie_a = self.make_resource("هم‌رتبه ۱")
        tie_b = self.make_resource("هم‌رتبه ۲")
        for resource in (tie_a, tie_b):
            self.event(resource, DL, None, True, utc(2026, 12, 9, 12))
        data = self.top("download", **{"from": "2026-12-09", "to": "2026-12-09"})
        tied = [item["id"] for item in data["results"] if item["count"] == 1]
        self.assertEqual(len(tied), 3)
        self.assertEqual(tied, sorted(tied))
        limited = self.top("download", limit=2, **{"from": "2026-12-09", "to": "2026-12-09"})
        self.assertEqual(len(limited["results"]), 2)
        self.assertEqual(self.top("download", limit=500, **{"from": "2026-12-09", "to": "2026-12-09"})["metric"], "download")

    def test_metric_and_limit_validation(self):
        admin = self.client_for(self.admin)
        for query, key in (
            ({}, "metric"), ({"metric": "views"}, "metric"),
            ({"metric": "read", "limit": "0"}, "limit"), ({"metric": "read", "limit": "abc"}, "limit"),
            ({"metric": "read", "limit": "-1"}, "limit"), ({"metric": "read", "limit": "1.5"}, "limit"),
            ({"metric": "read", "limit": "١٢"}, "limit"),
        ):
            with self.subTest(query=query):
                response = admin.get(TOP, query)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn(key, response.data["errors"])

    def test_range_errors_apply_to_the_ranking_too(self):
        response = self.client_for(self.admin).get(
            TOP, {"metric": "read", "from": "2026-12-10", "to": "2026-12-09"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("to", response.data["errors"])

    def test_nothing_in_range_gives_an_empty_list(self):
        data = self.top("page_view", **{"from": "2025-01-01", "to": "2025-01-31"})
        self.assertEqual(data["results"], [])


class RangeTests(ReportBase):
    def setUp(self):
        super().setUp()
        self.resource = self.make_resource("عمومی")

    def page_views(self, **query):
        return self.overview(**query)["usage"]["page_views"]

    def test_default_range_is_the_last_thirty_days(self):
        now = timezone.now()
        self.event(self.resource, PV, None, True, now - timedelta(days=29))
        self.event(self.resource, PV, None, True, now - timedelta(days=31))
        data = self.overview()
        self.assertEqual(data["usage"]["page_views"], 1)
        span = parse_iso(data["range"]["to"]) - parse_iso(data["range"]["from"])
        self.assertAlmostEqual(span.total_seconds(), 30 * 86400, delta=5)

    def test_only_from_runs_until_now(self):
        now = timezone.now()
        self.event(self.resource, PV, None, True, now - timedelta(days=5))
        self.event(self.resource, PV, None, True, now - timedelta(days=20))
        start = (now - timedelta(days=10)).strftime("%Y-%m-%d")
        self.assertEqual(self.page_views(**{"from": start}), 1)

    def test_only_to_looks_thirty_days_back(self):
        self.event(self.resource, PV, None, True, utc(2026, 11, 10, 0, 0, 0))
        self.event(self.resource, PV, None, True, utc(2026, 11, 9, 23, 59, 59))
        self.event(self.resource, PV, None, True, utc(2026, 12, 9, 23, 59, 59))
        self.event(self.resource, PV, None, True, utc(2026, 12, 10, 0, 0, 0))
        data = self.overview(to="2026-12-09")
        self.assertEqual(data["usage"]["page_views"], 2)
        self.assertEqual(data["range"], {"from": "2026-11-10T00:00:00Z", "to": "2026-12-09T23:59:59Z"})

    def test_datetime_bounds_are_inclusive_on_both_ends(self):
        for when in (utc(2026, 12, 9, 10, 29, 59), utc(2026, 12, 9, 10, 30), utc(2026, 12, 9, 11, 30),
                     utc(2026, 12, 9, 11, 30, 1)):
            self.event(self.resource, PV, None, True, when)
        data = self.overview(**{"from": "2026-12-09T10:30:00Z", "to": "2026-12-09T11:30:00Z"})
        self.assertEqual(data["usage"]["page_views"], 2)
        self.assertEqual(data["range"], {"from": "2026-12-09T10:30:00Z", "to": "2026-12-09T11:30:00Z"})

    def test_invalid_ranges_are_rejected_under_the_right_key(self):
        future = (timezone.now() + timedelta(days=5)).strftime("%Y-%m-%d")
        cases = [
            ({"from": "2026-12-10", "to": "2026-12-09"}, "to"),
            ({"from": "2026-12-09T11:00:00Z", "to": "2026-12-09T10:00:00Z"}, "to"),
            ({"from": "2024-01-01", "to": "2025-01-01"}, "to"),          # ۳۶۷ روز
            ({"from": "2020-01-01"}, "from"),                              # بدون to، بیش از ۳۶۶ روز
            ({"from": future}, "from"),                                    # شروع در آینده
            ({"from": "yesterday"}, "from"),
            ({"to": "2026-13-45"}, "to"),
            ({"from": "2026-12-09T25:00:00Z"}, "from"),
        ]
        for query, key in cases:
            with self.subTest(query=query):
                response = self.client_for(self.admin).get(OVERVIEW, query)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn(key, response.data["errors"])

    def test_a_range_of_exactly_366_days_is_allowed(self):
        data = self.overview(**{"from": "2024-01-01", "to": "2024-12-31"})
        self.assertEqual(data["range"], {"from": "2024-01-01T00:00:00Z", "to": "2024-12-31T23:59:59Z"})


class ReportPermissionTests(ReportBase):
    def test_only_admin_can_read_reports(self):
        for user, expected in [(None, 401), (self.librarian, 403), (self.reader, 403)]:
            client = self.client_for(user)
            for url in (OVERVIEW, f"{TOP}?metric=download"):
                with self.subTest(user=getattr(user, "username", "guest"), url=url):
                    self.assertEqual(client.get(url).status_code, expected)
        self.assertEqual(self.client_for(self.root).get(OVERVIEW).status_code, 200)

    def test_reports_are_read_only_and_create_no_events(self):
        admin = self.client_for(self.admin)
        for url in (OVERVIEW, TOP):
            for method in ("post", "put", "patch", "delete"):
                with self.subTest(url=url, method=method):
                    self.assertEqual(getattr(admin, method)(url, {}, format="json").status_code, 405)
        admin.get(OVERVIEW)
        admin.get(TOP, {"metric": "download"})
        self.assertEqual(UsageEvent.objects.count(), 0)


class UsageIntegrationTests(ReportBase):
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root_dir = Path(tmp.name).resolve()
        override = override_settings(PRIVATE_FILE_STORAGE_ROOT=self.root_dir)
        override.enable()
        self.addCleanup(override.disable)

    def add_file(self, resource):
        content = PDF + uuid.uuid4().bytes
        relative = Path("ab") / f"{uuid.uuid4().hex}.pdf"
        target = self.root_dir / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        resource_file, _ = ResourceFile.objects.get_or_create(resource=resource, file_type="pdf")
        return FileVersion.objects.create(
            file=resource_file, stored_path=relative.as_posix(), original_name="book.pdf",
            size=len(content), sha256=hashlib.sha256(content).hexdigest(), is_current=True)

    @staticmethod
    def drain(response):
        b"".join(response.streaming_content)
        if not response.closed:  # بستن دوباره پاسخ استریم، request_finished می‌فرستد و اتصال تست را می‌بندد
            response.close()

    def test_real_requests_are_counted_separately_and_reports_create_no_events(self):
        resource = self.make_resource("با فایل")
        self.add_file(resource)
        base = f"/api/resources/{resource.pk}/"
        self.assertEqual(self.client.get(base).status_code, 200)
        for action in ("read", "download"):
            response = self.client.get(f"{base}{action}/")
            self.assertEqual(response.status_code, 200)
            self.drain(response)
        usage = self.overview()["usage"]
        self.assertEqual(usage["page_views"], 1)
        self.assertEqual(usage["reads"], 1)
        self.assertEqual(usage["downloads"], 1)
        self.assertEqual(usage["failed_reads"] + usage["failed_downloads"], 0)
        self.assertEqual(self.top("download")["results"][0]["id"], str(resource.pk))
        self.assertEqual(self.top("page_view")["results"][0]["count"], 1)
        self.assertEqual(UsageEvent.objects.count(), 3)          # گزارش‌گیری رویداد نساخت
