from datetime import timedelta

from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TestCase, TransactionTestCase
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

    def test_resource_search_fields_are_filled_on_save_and_tags_work(self):
        self.resource.refresh_from_db()
        # سیگنال ذخیره، نمایه را از فراداده می‌سازد
        self.assertEqual(self.resource.search_text, "کتاب")
        self.assertIsNotNone(self.resource.search_vector)
        self.resource.tags.add(Tag.objects.create(name="آموزشی"))
        self.assertEqual(self.resource.tags.count(), 1)


class SubscriptionDedupeMigrationTests(TransactionTestCase):
    """ارتقای 0003 به 0004 با چند اشتراک فعال تکراری نباید شکست بخورد."""

    migrate_from = [("library", "0003_activitylog_plan_subscription_accessgrant_and_more")]
    migrate_to = [("library", "0004_filetext_subscriptionoperation_tag_usageevent_and_more")]

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_from)
        old_apps = executor.loader.project_state(self.migrate_from).apps
        User = old_apps.get_model("users", "User")
        Plan = old_apps.get_model("library", "Plan")
        Subscription = old_apps.get_model("library", "Subscription")

        self.user_id = User.objects.create(username="u1", email="u1@example.com").pk
        other_user_id = User.objects.create(username="u2", email="u2@example.com").pk
        self.plan_id = Plan.objects.create(name="ماهانه", duration_days=30).pk
        other_plan_id = Plan.objects.create(name="سالانه", duration_days=365).pk
        self.now = timezone.now()

        def make(user_id, plan_id, days, status="active"):
            return Subscription.objects.create(
                user_id=user_id, plan_id=plan_id, status=status,
                start_date=self.now, end_date=self.now + timedelta(days=days),
            ).pk

        self.short_ids = [
            make(self.user_id, self.plan_id, 10),
            make(self.user_id, self.plan_id, 30),
        ]
        self.longest_id = make(self.user_id, self.plan_id, 60)
        # end_date برابر با رکورد قبلی؛ جدیدتر است، پس همین فعال می‌ماند
        self.newest_id = make(self.user_id, self.plan_id, 60)
        self.cancelled_id = make(self.user_id, self.plan_id, 5, status="cancelled")
        self.other_user_id = make(other_user_id, self.plan_id, 20)
        self.other_plan_id = make(self.user_id, other_plan_id, 20)

        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_to)
        self.apps = executor.loader.project_state(self.migrate_to).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_duplicate_active_subscriptions_are_resolved_before_constraint(self):
        Subscription = self.apps.get_model("library", "Subscription")
        ActivityLog = self.apps.get_model("library", "ActivityLog")

        active = Subscription.objects.filter(
            status="active", user_id=self.user_id, plan_id=self.plan_id)
        self.assertEqual(active.count(), 1)
        self.assertEqual(active.get().pk, self.newest_id)

        # هیچ رکوردی حذف نشده و سابقه کامل است
        self.assertEqual(
            Subscription.objects.filter(user_id=self.user_id, plan_id=self.plan_id).count(), 5)
        for pk in self.short_ids + [self.longest_id]:
            self.assertEqual(Subscription.objects.get(pk=pk).status, "expired")
        self.assertEqual(Subscription.objects.get(pk=self.cancelled_id).status, "cancelled")

        # گروه‌های دیگر دست نخورده‌اند
        self.assertEqual(Subscription.objects.get(pk=self.other_user_id).status, "active")
        self.assertEqual(Subscription.objects.get(pk=self.other_plan_id).status, "active")

        changes = ActivityLog.objects.filter(action="subscription.dedupe_active")
        self.assertEqual(changes.count(), 3)

        # محدودیت جدید اعمال شده است
        with self.assertRaises(IntegrityError), transaction.atomic():
            Subscription.objects.create(
                user_id=self.user_id, plan_id=self.plan_id, status="active",
                start_date=self.now, end_date=self.now + timedelta(days=1))