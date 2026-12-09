from datetime import timedelta

from django.db import IntegrityError, transaction
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from users.models import User

from .models import (
    FileText, FileVersion, Plan, Resource, ResourceFile, Subscription,
    SubscriptionOperation, Tag, UsageEvent,
)
from .text_normalize import normalize_fa


class NormalizeFaTests(SimpleTestCase):
    def test_arabic_letters_become_persian(self):
        self.assertEqual(normalize_fa("كتاب علي"), "کتاب علی")

    def test_diacritics_and_tatweel_are_removed(self):
        self.assertEqual(normalize_fa("مَدرَسه"), "مدرسه")
        self.assertEqual(normalize_fa("كـتاب"), "کتاب")

    def test_zwnj_is_removed(self):
        self.assertEqual(normalize_fa("می‌خواهم"), "میخواهم")

    def test_digits_become_latin(self):
        self.assertEqual(normalize_fa("سال ۱۳۹۰ و ١٢٣"), "سال 1390 و 123")

    def test_extra_spaces_are_collapsed(self):
        self.assertEqual(normalize_fa("  چند \n  فاصله "), "چند فاصله")

    def test_empty_values(self):
        self.assertEqual(normalize_fa(None), "")
        self.assertEqual(normalize_fa(""), "")


class Sprint2ModelTests(TestCase):
    def setUp(self):
        self.now = timezone.now()
        self.user = User.objects.create_user("u1", "u1@example.com", "Str0ng-Pass-123")
        self.plan = Plan.objects.create(name="ماهانه", duration_days=30)
        self.resource = Resource.objects.create(title="کتاب")

    def subscription_kwargs(self, **overrides):
        data = dict(
            user=self.user, plan=self.plan,
            start_date=self.now, end_date=self.now + timedelta(days=30),
        )
        data.update(overrides)
        return data

    def make_version(self, sha="a" * 64):
        resource_file = ResourceFile.objects.create(resource=self.resource, file_type="pdf")
        return FileVersion.objects.create(
            file=resource_file, stored_path="ab/x.pdf", original_name="x.pdf", size=10, sha256=sha)

    def test_only_one_active_subscription_per_user_and_plan(self):
        Subscription.objects.create(status="active", **self.subscription_kwargs())
        with self.assertRaises(IntegrityError), transaction.atomic():
            Subscription.objects.create(status="active", **self.subscription_kwargs())
        # لغوشده یا منقضی‌شده‌ها محدودیت ندارند
        Subscription.objects.create(status="cancelled", **self.subscription_kwargs())
        Subscription.objects.create(status="expired", **self.subscription_kwargs())

    def test_subscription_operation_request_id_is_unique(self):
        subscription = Subscription.objects.create(status="active", **self.subscription_kwargs())
        first = SubscriptionOperation.objects.create(
            subscription=subscription, kind="activate", performed_by=self.user)
        with self.assertRaises(IntegrityError), transaction.atomic():
            SubscriptionOperation.objects.create(
                subscription=subscription, kind="renew", request_id=first.request_id)
        second = SubscriptionOperation.objects.create(subscription=subscription, kind="renew")
        self.assertNotEqual(first.request_id, second.request_id)

    def test_new_file_version_starts_pending_without_error(self):
        version = self.make_version()
        self.assertEqual(version.extraction_status, "pending")
        self.assertEqual(version.extraction_error, "")
        self.assertIsNone(version.extracted_at)

    def test_file_text_is_one_to_one_with_version(self):
        version = self.make_version()
        FileText.objects.create(version=version, text="متن", normalized_text="متن", char_count=3)
        with self.assertRaises(IntegrityError), transaction.atomic():
            FileText.objects.create(version=version, text="x", normalized_text="x")
        self.assertEqual(FileText.objects.get(version=version).text, "متن")

    def test_usage_event_defaults_and_anonymous_user(self):
        event = UsageEvent.objects.create(resource=self.resource, kind="page_view")
        self.assertTrue(event.success)
        self.assertIsNone(event.user)
        self.assertIsNotNone(event.created_at)

    def test_resource_search_fields_start_empty_and_tags_work(self):
        self.resource.refresh_from_db()
        self.assertEqual(self.resource.search_text, "")
        self.assertIsNone(self.resource.search_vector)
        self.resource.tags.add(Tag.objects.create(name="آموزشی"))
        self.assertEqual(self.resource.tags.count(), 1)