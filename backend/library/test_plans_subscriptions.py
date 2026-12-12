from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.db import close_old_connections, connections
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from .models import ActivityLog, Category, Plan, Resource, Subscription, SubscriptionOperation

User = get_user_model()


def make_user(username, role="user", **extra):
    return User.objects.create_user(
        username=username, email=f"{username}@example.com", role=role, **extra
    )


class BillingTestBase(APITestCase):
    def setUp(self):
        self.admin = make_user("admin", "admin")
        self.librarian = make_user("librarian", "librarian")
        self.user = make_user("user")
        self.other_user = make_user("other")
        self.inactive_user = make_user("inactive", is_active=False)
        self.category = Category.objects.create(name="کامپیوتر")
        self.plan = Plan.objects.create(name="ماهانه", duration_days=30)
        self.plan.covered_categories.add(self.category)

        self.plan_list = reverse("plan-list")
        self.subscription_list = reverse("subscription-list")
        self.plan_detail = reverse("plan-detail", args=[self.plan.pk])
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def activate(self, user=None, plan=None, request_id=None):
        return self.client.post(
            self.subscription_list,
            {
                "user_id": (user or self.user).pk,
                "plan_id": (plan or self.plan).pk,
                "request_id": str(request_id or uuid4()),
            },
            format="json",
        )

    def renew(self, subscription, request_id=None):
        return self.client.post(
            reverse("subscription-renew", args=[subscription.pk]),
            {"request_id": str(request_id or uuid4())},
            format="json",
        )

    def make_subscription(self, **overrides):
        now = timezone.now()
        data = dict(
            user=self.user,
            plan=self.plan,
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=5),
            end_date=now + timedelta(days=25),
        )
        data.update(overrides)
        return Subscription.objects.create(**data)


class PlanApiTests(BillingTestBase):
    def test_admin_creates_plan(self):
        resource = Resource.objects.create(title="کتاب")
        response = self.client.post(
            self.plan_list,
            {
                "name": "سالانه",
                "duration_days": 365,
                "description": "دسترسی یک‌ساله",
                "is_active": True,
                "category_ids": [self.category.pk],
                "resource_ids": [resource.pk],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["name"], "سالانه")
        self.assertEqual(response.data["duration_days"], 365)
        self.assertEqual(response.data["categories"], [{"id": self.category.pk, "name": "کامپیوتر"}])
        self.assertEqual(response.data["resources"], [{"id": str(resource.pk), "title": "کتاب"}])
        self.assertTrue(
            ActivityLog.objects.filter(action="plan.create", target_id=str(response.data["id"])).exists()
        )

    def test_duplicate_name_is_rejected(self):
        response = self.client.post(
            self.plan_list, {"name": "ماهانه", "duration_days": 10}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("name", response.data["errors"])

    def test_duration_must_be_positive(self):
        response = self.client.post(
            self.plan_list, {"name": "بد", "duration_days": 0}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("duration_days", response.data["errors"])

    def test_is_active_filter(self):
        inactive = Plan.objects.create(name="قدیمی", duration_days=90, is_active=False)

        active_only = self.client.get(self.plan_list, {"is_active": "true"})
        inactive_only = self.client.get(self.plan_list, {"is_active": "false"})

        self.assertEqual([item["id"] for item in active_only.data["results"]], [self.plan.pk])
        self.assertEqual([item["id"] for item in inactive_only.data["results"]], [inactive.pk])

    def test_is_active_unknown_value_is_rejected(self):
        response = self.client.get(self.plan_list, {"is_active": "maybe"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("is_active", response.data["errors"])

    def test_list_is_paginated_with_stable_order(self):
        Plan.objects.create(name="سالانه", duration_days=365)
        response = self.client.get(self.plan_list)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            set(response.data),
            {"count", "page", "page_size", "total_pages", "next", "previous", "results"},
        )
        self.assertEqual(response.data["results"][0]["name"], "سالانه")  # جدیدترین (id بزرگ‌تر) اول

    def test_patch_updates_plan_and_logs(self):
        response = self.client.patch(
            self.plan_detail, {"duration_days": 60, "is_active": False}, format="json"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["duration_days"], 60)
        self.assertFalse(response.data["is_active"])
        self.assertTrue(
            ActivityLog.objects.filter(action="plan.update", target_id=str(self.plan.pk)).exists()
        )

    def test_patch_does_not_change_existing_subscription_end_date(self):
        subscription = self.make_subscription()
        old_end = subscription.end_date

        self.client.patch(self.plan_detail, {"duration_days": 60}, format="json")

        subscription.refresh_from_db()
        self.assertEqual(subscription.end_date, old_end)

    def test_put_is_not_allowed(self):
        response = self.client.put(self.plan_detail, {"name": "x"}, format="json")
        self.assertEqual(response.status_code, 405)

    def test_guest_gets_401(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.plan_list).status_code, 401)
        self.assertEqual(
            self.client.post(self.plan_list, {"name": "x", "duration_days": 5}, format="json").status_code,
            401,
        )
        self.assertEqual(
            self.client.patch(self.plan_detail, {"name": "y"}, format="json").status_code, 401
        )

    def test_non_admin_gets_403(self):
        for user in (self.librarian, self.user):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(self.plan_list).status_code, 403)
            self.assertEqual(
                self.client.post(
                    self.plan_list, {"name": "x", "duration_days": 5}, format="json"
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(self.plan_detail, {"name": "y"}, format="json").status_code, 403
            )


class SubscriptionActivationTests(BillingTestBase):
    def test_activation_succeeds(self):
        response = self.activate()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["status"], "active")
        self.assertEqual(response.data["plan"], {"id": self.plan.pk, "name": "ماهانه"})
        self.assertEqual(response.data["user"], {"id": self.user.pk, "username": "user"})
        subscription = Subscription.objects.get(pk=response.data["id"])
        self.assertEqual(subscription.end_date - subscription.start_date, timedelta(days=30))
        self.assertEqual(subscription.created_by, self.admin)
        self.assertEqual(
            SubscriptionOperation.objects.get(subscription=subscription).kind, "activate"
        )
        self.assertTrue(
            ActivityLog.objects.filter(
                action="subscription.activate", target_id=str(subscription.pk), result="success"
            ).exists()
        )

    def test_second_activation_is_rejected(self):
        self.assertEqual(self.activate().status_code, 201)
        response = self.activate()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "already_exists")
        self.assertEqual(response.data["subscription_id"], str(Subscription.objects.get().pk))
        self.assertEqual(Subscription.objects.count(), 1)
        self.assertTrue(
            ActivityLog.objects.filter(action="subscription.activate", result="failure").exists()
        )

    def test_active_record_with_past_end_date_still_conflicts(self):
        now = timezone.now()
        existing = self.make_subscription(
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=40),
            end_date=now - timedelta(days=10),
        )

        response = self.activate()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["subscription_id"], str(existing.pk))

    def test_inactive_plan_is_rejected(self):
        inactive = Plan.objects.create(name="قدیمی", duration_days=10, is_active=False)
        response = self.activate(plan=inactive)

        self.assertEqual(response.status_code, 400)
        self.assertIn("plan_id", response.data["errors"])
        self.assertEqual(Subscription.objects.count(), 0)
        log = ActivityLog.objects.get(action="subscription.activate")
        self.assertEqual(log.result, ActivityLog.Result.FAILURE)
        self.assertIn("plan_id", log.note)

    def test_inactive_user_is_rejected(self):
        response = self.activate(user=self.inactive_user)

        self.assertEqual(response.status_code, 400)
        self.assertIn("user_id", response.data["errors"])
        log = ActivityLog.objects.get(action="subscription.activate")
        self.assertEqual(log.result, ActivityLog.Result.FAILURE)
        self.assertIn("user_id", log.note)

    def test_rejected_activation_logs_only_field_names(self):
        response = self.client.post(
            self.subscription_list,
            {
                "user_id": self.inactive_user.pk,
                "plan_id": self.plan.pk,
                "request_id": "not-a-uuid",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(set(response.data["errors"]), {"user_id", "request_id"})
        log = ActivityLog.objects.get(action="subscription.activate")
        self.assertEqual(log.result, ActivityLog.Result.FAILURE)
        self.assertEqual(log.target_id, "")
        self.assertIn("user_id", log.note)
        self.assertIn("request_id", log.note)
        self.assertNotIn("not-a-uuid", log.note)
        self.assertNotIn(str(self.inactive_user.pk), log.note)
        self.assertNotIn(str(self.plan.pk), log.note)

    def test_same_request_id_applies_only_once(self):
        request_id = uuid4()
        first = self.activate(request_id=request_id)
        second = self.activate(request_id=request_id)

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(first.data["id"], second.data["id"])
        self.assertEqual(Subscription.objects.count(), 1)
        self.assertEqual(SubscriptionOperation.objects.count(), 1)

    def test_same_request_id_for_other_user_is_rejected(self):
        request_id = uuid4()
        self.assertEqual(self.activate(request_id=request_id).status_code, 201)

        response = self.activate(user=self.other_user, request_id=request_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["request_id"], str(request_id))
        self.assertEqual(Subscription.objects.count(), 1)

    def test_invalid_request_id_is_rejected(self):
        response = self.client.post(
            self.subscription_list,
            {"user_id": self.user.pk, "plan_id": self.plan.pk, "request_id": "not-a-uuid"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("request_id", response.data["errors"])

    def test_guest_gets_401_and_non_admin_gets_403(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.activate().status_code, 401)

        for user in (self.librarian, self.user):
            self.client.force_authenticate(user)
            self.assertEqual(self.activate().status_code, 403)
        self.assertEqual(Subscription.objects.count(), 0)


class SubscriptionRenewTests(BillingTestBase):
    def test_renew_active_extends_from_current_end_date(self):
        subscription = self.make_subscription()
        old_end = subscription.end_date

        response = self.renew(subscription)

        self.assertEqual(response.status_code, 200)
        subscription.refresh_from_db()
        self.assertEqual(subscription.end_date, old_end + timedelta(days=30))
        self.assertEqual(subscription.status, Subscription.Status.ACTIVE)
        operation = SubscriptionOperation.objects.get(kind="renew")
        self.assertEqual(operation.previous_end_date, old_end)
        self.assertEqual(operation.new_end_date, subscription.end_date)
        self.assertTrue(
            ActivityLog.objects.filter(action="subscription.renew", result="success").exists()
        )

    def test_renew_expired_restarts_from_now(self):
        now = timezone.now()
        subscription = self.make_subscription(
            status=Subscription.Status.EXPIRED,
            start_date=now - timedelta(days=60),
            end_date=now - timedelta(days=30),
        )

        response = self.renew(subscription)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["status"], "active")
        subscription.refresh_from_db()
        self.assertEqual(subscription.status, Subscription.Status.ACTIVE)
        self.assertAlmostEqual(
            (subscription.start_date - now).total_seconds(), 0, delta=5
        )
        self.assertEqual(subscription.end_date - subscription.start_date, timedelta(days=30))

    def test_renew_active_record_with_past_end_date_restarts_from_now(self):
        now = timezone.now()
        subscription = self.make_subscription(
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=40),
            end_date=now - timedelta(days=10),
        )

        response = self.renew(subscription)

        self.assertEqual(response.status_code, 200)
        subscription.refresh_from_db()
        self.assertAlmostEqual((subscription.start_date - now).total_seconds(), 0, delta=5)
        self.assertEqual(subscription.end_date - subscription.start_date, timedelta(days=30))

    def test_renew_cancelled_is_rejected(self):
        subscription = self.make_subscription(status=Subscription.Status.CANCELLED)

        response = self.renew(subscription)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["errors"]["non_field_errors"],
            ["اشتراک لغوشده را نمی‌شود تمدید کرد؛ اشتراک جدید فعال کنید."],
        )
        self.assertTrue(
            ActivityLog.objects.filter(action="subscription.renew", result="failure").exists()
        )

    def test_same_request_id_renews_only_once(self):
        subscription = self.make_subscription()
        request_id = uuid4()

        first = self.renew(subscription, request_id=request_id)
        second = self.renew(subscription, request_id=request_id)

        self.assertEqual((first.status_code, second.status_code), (200, 200))
        self.assertEqual(first.data["end_date"], second.data["end_date"])
        self.assertEqual(SubscriptionOperation.objects.filter(kind="renew").count(), 1)

    def test_request_id_of_other_subscription_is_rejected(self):
        subscription = self.make_subscription()
        other = self.make_subscription(user=self.other_user)
        request_id = uuid4()
        self.assertEqual(self.renew(other, request_id=request_id).status_code, 200)

        response = self.renew(subscription, request_id=request_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["request_id"], str(request_id))

    def test_renew_requires_request_id(self):
        subscription = self.make_subscription()
        response = self.client.post(
            reverse("subscription-renew", args=[subscription.pk]), {}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("request_id", response.data["errors"])

    def test_renew_unknown_subscription_is_404(self):
        response = self.client.post(
            reverse("subscription-renew", args=[999999]),
            {"request_id": str(uuid4())},
            format="json",
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["code"], "not_found")

    def test_guest_gets_401_and_non_admin_gets_403(self):
        subscription = self.make_subscription()

        self.client.force_authenticate(None)
        self.assertEqual(self.renew(subscription).status_code, 401)
        self.assertEqual(
            self.client.post(reverse("subscription-cancel", args=[subscription.pk])).status_code, 401
        )

        for user in (self.librarian, self.user):
            self.client.force_authenticate(user)
            self.assertEqual(self.renew(subscription).status_code, 403)
            self.assertEqual(
                self.client.post(
                    reverse("subscription-cancel", args=[subscription.pk])
                ).status_code,
                403,
            )
        subscription.refresh_from_db()
        self.assertEqual(subscription.status, Subscription.Status.ACTIVE)


class SubscriptionCancelTests(BillingTestBase):
    def test_cancel_sets_status_and_logs(self):
        subscription = self.make_subscription()
        response = self.client.post(reverse("subscription-cancel", args=[subscription.pk]))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["status"], "cancelled")
        subscription.refresh_from_db()
        self.assertEqual(subscription.status, Subscription.Status.CANCELLED)
        self.assertTrue(
            ActivityLog.objects.filter(action="subscription.cancel", result="success").exists()
        )

    def test_cancel_twice_returns_200_without_change(self):
        subscription = self.make_subscription()
        url = reverse("subscription-cancel", args=[subscription.pk])

        first = self.client.post(url)
        second = self.client.post(url)

        self.assertEqual((first.status_code, second.status_code), (200, 200))
        self.assertEqual(first.data["status"], second.data["status"])
        self.assertEqual(Subscription.objects.get().status, Subscription.Status.CANCELLED)


class SubscriptionListTests(BillingTestBase):
    def test_status_filter_uses_effective_status(self):
        now = timezone.now()
        active = self.make_subscription()
        expired_by_time = self.make_subscription(
            user=self.other_user,
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=40),
            end_date=now - timedelta(days=1),
        )
        cancelled = self.make_subscription(
            user=self.librarian, status=Subscription.Status.CANCELLED
        )

        active_ids = [item["id"] for item in self.client.get(self.subscription_list, {"status": "active"}).data["results"]]
        expired_ids = [item["id"] for item in self.client.get(self.subscription_list, {"status": "expired"}).data["results"]]
        cancelled_ids = [item["id"] for item in self.client.get(self.subscription_list, {"status": "cancelled"}).data["results"]]

        self.assertEqual(active_ids, [active.pk])
        self.assertEqual(expired_ids, [expired_by_time.pk])
        self.assertEqual(cancelled_ids, [cancelled.pk])
        self.assertEqual(
            [item["status"] for item in self.client.get(self.subscription_list).data["results"]],
            ["cancelled", "expired", "active"],
        )

    def test_user_and_plan_filters(self):
        self.make_subscription()
        self.make_subscription(user=self.other_user)

        response = self.client.get(self.subscription_list, {"user": self.other_user.pk})

        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["user"]["id"], self.other_user.pk)

    def test_invalid_filter_values_are_rejected(self):
        self.assertEqual(
            self.client.get(self.subscription_list, {"user": "abc"}).status_code, 400
        )
        self.assertEqual(
            self.client.get(self.subscription_list, {"plan": "abc"}).status_code, 400
        )
        response = self.client.get(self.subscription_list, {"status": "paused"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("status", response.data["errors"])

    def test_guest_gets_401_and_non_admin_gets_403(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.subscription_list).status_code, 401)

        for user in (self.librarian, self.user):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(self.subscription_list).status_code, 403)


class MeSubscriptionsTests(BillingTestBase):
    def test_me_returns_only_own_subscriptions_newest_first(self):
        now = timezone.now()
        older = Subscription.objects.create(
            user=self.user,
            plan=self.plan,
            status=Subscription.Status.EXPIRED,
            start_date=now - timedelta(days=400),
            end_date=now - timedelta(days=370),
        )
        newer = Subscription.objects.create(
            user=self.user,
            plan=self.plan,
            status=Subscription.Status.CANCELLED,
            start_date=now - timedelta(days=10),
            end_date=now + timedelta(days=20),
        )
        Subscription.objects.create(
            user=self.other_user,
            plan=self.plan,
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=1),
            end_date=now + timedelta(days=29),
        )

        self.client.force_authenticate(self.user)
        response = self.client.get("/api/auth/me/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.data["subscriptions"]], [newer.pk, older.pk])
        self.assertEqual(
            [item["status"] for item in response.data["subscriptions"]], ["cancelled", "expired"]
        )

    def test_me_returns_effective_status_of_active_record(self):
        now = timezone.now()
        subscription = self.make_subscription(
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=40),
            end_date=now - timedelta(days=10),
        )

        self.client.force_authenticate(self.user)
        response = self.client.get("/api/auth/me/")

        self.assertEqual(response.data["subscriptions"][0]["id"], subscription.pk)
        self.assertEqual(response.data["subscriptions"][0]["status"], "expired")

    def test_me_returns_at_most_ten(self):
        now = timezone.now()
        for index in range(12):
            Subscription.objects.create(
                user=self.user,
                plan=self.plan,
                status=Subscription.Status.EXPIRED,
                start_date=now - timedelta(days=400 + index),
                end_date=now - timedelta(days=370 + index),
            )

        self.client.force_authenticate(self.user)
        response = self.client.get("/api/auth/me/")

        self.assertEqual(len(response.data["subscriptions"]), 10)


class PlanDeactivationAccessTests(BillingTestBase):
    def test_deactivating_plan_cuts_access_on_next_request(self):
        now = timezone.now()
        resource = Resource.objects.create(
            title="منبع اشتراکی",
            status=Resource.Status.PUBLISHED,
            access_policy=Resource.AccessPolicy.SUBSCRIPTION,
        )
        resource.categories.add(self.category)
        Subscription.objects.create(
            user=self.user,
            plan=self.plan,
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=1),
            end_date=now + timedelta(days=29),
        )
        detail_url = reverse("resource-detail", args=[resource.pk])
        self.client.force_authenticate(self.user)

        self.assertTrue(self.client.get(detail_url).data["permissions"]["read"])

        self.plan.is_active = False
        self.plan.save(update_fields=["is_active"])

        self.assertFalse(self.client.get(detail_url).data["permissions"]["read"])


class ConcurrentSubscriptionTests(APITransactionTestCase):
    def setUp(self):
        self.admin = make_user("admin", "admin")
        self.user = make_user("user")
        self.plan = Plan.objects.create(name="ماهانه", duration_days=30)
        self.subscription_list = reverse("subscription-list")

    def run_in_thread(self, call):
        close_old_connections()
        try:
            client = APIClient()
            client.force_authenticate(self.admin)
            return call(client)
        finally:
            connections.close_all()

    def test_two_activations_create_one_subscription(self):
        def activate(_):
            return self.run_in_thread(
                lambda client: client.post(
                    self.subscription_list,
                    {
                        "user_id": self.user.pk,
                        "plan_id": self.plan.pk,
                        "request_id": str(uuid4()),
                    },
                    format="json",
                ).status_code
            )

        with ThreadPoolExecutor(max_workers=2) as executor:
            codes = sorted(executor.map(activate, [1, 2]))

        self.assertEqual(codes, [201, 409])
        self.assertEqual(Subscription.objects.count(), 1)

    def test_concurrent_renew_extends_exactly_twice(self):
        now = timezone.now()
        subscription = Subscription.objects.create(
            user=self.user,
            plan=self.plan,
            status=Subscription.Status.ACTIVE,
            start_date=now - timedelta(days=5),
            end_date=now + timedelta(days=25),
        )
        old_end = subscription.end_date
        url = reverse("subscription-renew", args=[subscription.pk])

        def renew(_):
            return self.run_in_thread(
                lambda client: client.post(
                    url, {"request_id": str(uuid4())}, format="json"
                ).status_code
            )

        with ThreadPoolExecutor(max_workers=2) as executor:
            codes = sorted(executor.map(renew, [1, 2]))

        self.assertEqual(codes, [200, 200])
        subscription.refresh_from_db()
        self.assertEqual(subscription.end_date, old_end + timedelta(days=60))
        self.assertEqual(SubscriptionOperation.objects.filter(kind="renew").count(), 2)
