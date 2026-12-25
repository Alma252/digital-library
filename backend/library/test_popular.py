from django.utils import timezone
from rest_framework.test import APITestCase

from users.models import User

from .models import AccessGrant, Resource, UsageEvent

POPULAR = "/api/resources/popular/"
LIST_KEYS = {
    "id", "title", "cover_image", "authors", "publication_year", "calendar",
    "language", "categories", "tags", "file_type", "access_status", "status",
    "access_policy",
}


class PopularResourceTests(APITestCase):
    def setUp(self):
        self.reader = User.objects.create_user("pop_reader", "pop_reader@example.com", "Str0ng-Pass-123")
        self.other = User.objects.create_user("pop_other", "pop_other@example.com", "Str0ng-Pass-123")

    def make_resource(self, title, **fields):
        fields.setdefault("status", Resource.Status.PUBLISHED)
        fields.setdefault("access_policy", Resource.AccessPolicy.PUBLIC)
        return Resource.objects.create(title=title, **fields)

    def event(self, resource, kind, success=True):
        return UsageEvent.objects.create(resource=resource, kind=kind, success=success)

    def titles(self, response):
        return [item["title"] for item in response.data["results"]]

    def test_guest_can_read_popular_list(self):
        book = self.make_resource("عمومی")
        self.event(book, UsageEvent.Kind.READ)
        response = self.client.get(POPULAR)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.titles(response), ["عمومی"])
        self.assertEqual(set(response.data["results"][0]), LIST_KEYS)

    def test_orders_by_successful_reads_then_page_views_then_id(self):
        more_reads = self.make_resource("مطالعه بیشتر")
        tied_more_views = self.make_resource("بازدید بیشتر")
        tied_fewer_views = self.make_resource("بازدید کمتر")
        for _ in range(3):
            self.event(more_reads, UsageEvent.Kind.READ)
        self.event(more_reads, UsageEvent.Kind.PAGE_VIEW)
        self.event(tied_more_views, UsageEvent.Kind.READ)
        self.event(tied_more_views, UsageEvent.Kind.READ)
        for _ in range(4):
            self.event(tied_more_views, UsageEvent.Kind.PAGE_VIEW)
        self.event(tied_fewer_views, UsageEvent.Kind.READ)
        self.event(tied_fewer_views, UsageEvent.Kind.READ)
        self.event(tied_fewer_views, UsageEvent.Kind.PAGE_VIEW)

        response = self.client.get(POPULAR, {"page_size": 10})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            self.titles(response),
            ["مطالعه بیشتر", "بازدید بیشتر", "بازدید کمتر"],
        )

    def test_equal_reads_and_views_use_id_as_tiebreaker(self):
        first = self.make_resource("اول")
        second = self.make_resource("دوم")
        self.event(first, UsageEvent.Kind.READ)
        self.event(second, UsageEvent.Kind.READ)
        expected = [resource.title for resource in sorted([first, second], key=lambda item: item.id)]
        response = self.client.get(POPULAR)
        self.assertEqual(self.titles(response), expected)

    def test_failed_events_and_downloads_do_not_change_rank(self):
        reads = self.make_resource("مطالعه")
        downloads = self.make_resource("فقط دانلود")
        self.event(reads, UsageEvent.Kind.READ)
        self.event(reads, UsageEvent.Kind.READ, success=False)
        for _ in range(8):
            self.event(downloads, UsageEvent.Kind.DOWNLOAD)
            self.event(downloads, UsageEvent.Kind.READ, success=False)
            self.event(downloads, UsageEvent.Kind.PAGE_VIEW, success=False)
        response = self.client.get(POPULAR)
        self.assertEqual(self.titles(response), ["مطالعه"])

    def test_page_views_break_ties_but_are_not_added_to_reads(self):
        fewer_reads = self.make_resource("یک مطالعه")
        many_views = self.make_resource("بازدید زیاد")
        self.event(fewer_reads, UsageEvent.Kind.READ)
        self.event(fewer_reads, UsageEvent.Kind.READ)
        for _ in range(20):
            self.event(many_views, UsageEvent.Kind.PAGE_VIEW)
        response = self.client.get(POPULAR)
        self.assertEqual(self.titles(response), ["یک مطالعه", "بازدید زیاد"])

    def test_hidden_draft_and_deleted_resources_are_not_listed_for_guest(self):
        public = self.make_resource("دیدنی")
        registered = self.make_resource("ثبت‌نامی", access_policy=Resource.AccessPolicy.REGISTERED)
        confidential = self.make_resource("محرمانه", access_policy=Resource.AccessPolicy.CONFIDENTIAL)
        draft = self.make_resource("پیش‌نویس", status=Resource.Status.DRAFT)
        deleted = self.make_resource("حذف‌شده", is_deleted=True, deleted_at=timezone.now())
        for resource in (public, registered, confidential, draft, deleted):
            self.event(resource, UsageEvent.Kind.READ)
            self.event(resource, UsageEvent.Kind.PAGE_VIEW)

        response = self.client.get(POPULAR, {"page_size": 50})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.titles(response), ["دیدنی"])
        body = response.content.decode()
        for hidden in ("ثبت‌نامی", "محرمانه", "پیش‌نویس", "حذف‌شده"):
            self.assertNotIn(hidden, body)

    def test_registered_user_sees_registered_resource_but_not_confidential_without_grant(self):
        registered = self.make_resource("ثبت‌نامی", access_policy=Resource.AccessPolicy.REGISTERED)
        confidential = self.make_resource("محرمانه", access_policy=Resource.AccessPolicy.CONFIDENTIAL)
        self.event(registered, UsageEvent.Kind.READ)
        self.event(confidential, UsageEvent.Kind.READ)
        self.client.force_authenticate(self.reader)
        response = self.client.get(POPULAR, {"page_size": 50})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.titles(response), ["ثبت‌نامی"])
        self.assertNotIn("محرمانه", response.content.decode())

    def test_confidential_resource_appears_only_with_a_valid_grant(self):
        confidential = self.make_resource("محرمانه", access_policy=Resource.AccessPolicy.CONFIDENTIAL)
        self.event(confidential, UsageEvent.Kind.READ)
        AccessGrant.objects.create(
            user=self.reader,
            resource=confidential,
            operation=AccessGrant.Operation.VIEW_INFO,
        )
        self.client.force_authenticate(self.reader)
        visible = self.client.get(POPULAR)
        self.assertEqual(self.titles(visible), ["محرمانه"])

        self.client.force_authenticate(self.other)
        hidden = self.client.get(POPULAR)
        self.assertEqual(hidden.status_code, 200, hidden.data)
        self.assertEqual(hidden.data["count"], 0)

    def test_page_out_of_range_is_404(self):
        book = self.make_resource("عمومی")
        self.event(book, UsageEvent.Kind.PAGE_VIEW)
        response = self.client.get(POPULAR, {"page": 2})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "not_found")
