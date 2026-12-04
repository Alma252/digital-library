from datetime import timedelta

from django.contrib.auth.models import AnonymousUser, Group
from django.utils import timezone
from rest_framework.test import APITestCase

from users.models import User

from .access import AccessContext, get_access_status, get_permissions
from .models import AccessGrant, Category, Plan, Resource, Subscription

P = Resource.AccessPolicy


def make_resource(title="کتاب", policy=P.SUBSCRIPTION):
    return Resource.objects.create(
        title=title, status=Resource.Status.PUBLISHED, access_policy=policy
    )


class AccessTestBase(APITestCase):
    def setUp(self):
        self.now = timezone.now()
        self.user = User.objects.create_user("reader", "r@example.com", "Str0ng-Pass-123")
        self.category = Category.objects.create(name="تاریخ")
        self.plan = Plan.objects.create(name="ماهانه", duration_days=30)
        self.plan.covered_categories.add(self.category)

    def subscribe(self, **overrides):
        data = dict(
            user=self.user, plan=self.plan, status=Subscription.Status.ACTIVE,
            start_date=self.now - timedelta(days=1), end_date=self.now + timedelta(days=29),
        )
        data.update(overrides)
        return Subscription.objects.create(**data)

    def grant(self, resource=None, category=None, operation="read", **overrides):
        data = dict(user=self.user, resource=resource, category=category, operation=operation)
        data.update(overrides)
        return AccessGrant.objects.create(**data)

    def perms(self, resource, user=None, now=None):
        user = self.user if user is None else user
        return get_permissions(AccessContext(user, now=now), resource)


class SubscriptionAccessTests(AccessTestBase):
    def setUp(self):
        super().setUp()
        self.resource = make_resource()
        self.resource.categories.add(self.category)

    def test_without_subscription_no_file_access(self):
        self.assertEqual(
            self.perms(self.resource), {"preview": False, "read": False, "download": False}
        )

    def test_active_subscription_covering_category_allows_read_and_download(self):
        self.subscribe()
        perms = self.perms(self.resource)
        self.assertTrue(perms["read"])
        self.assertTrue(perms["download"])
        self.assertFalse(perms["preview"])
        self.assertEqual(get_access_status(perms), "full")

    def test_plan_membership_is_not_unlimited_access(self):
        self.subscribe()
        other = make_resource("کتاب خارج از پوشش")
        self.assertFalse(self.perms(other)["read"])

    def test_plan_can_cover_a_single_resource(self):
        self.subscribe()
        other = make_resource("کتاب دیگر")
        self.plan.covered_resources.add(other)
        self.assertTrue(self.perms(other)["read"])

    def test_expiry_moment_is_exact(self):
        sub = self.subscribe()
        before = sub.end_date - timedelta(seconds=1)
        self.assertTrue(self.perms(self.resource, now=before)["read"])
        self.assertFalse(self.perms(self.resource, now=sub.end_date)["read"])

    def test_cancelled_expired_or_inactive_plan_does_not_grant(self):
        sub = self.subscribe(status=Subscription.Status.CANCELLED)
        self.assertFalse(self.perms(self.resource)["read"])
        sub.status = Subscription.Status.EXPIRED
        sub.save()
        self.assertFalse(self.perms(self.resource)["read"])
        sub.status = Subscription.Status.ACTIVE
        sub.save()
        self.assertTrue(self.perms(self.resource)["read"])
        self.plan.is_active = False
        self.plan.save()
        self.assertFalse(self.perms(self.resource)["read"])

    def test_subscription_of_another_user_does_not_leak(self):
        other_user = User.objects.create_user("other", "o@example.com", "Str0ng-Pass-123")
        self.subscribe(user=other_user)
        self.assertFalse(self.perms(self.resource)["read"])

    def test_guest_never_gets_subscription_access(self):
        self.subscribe()
        self.assertFalse(self.perms(self.resource, user=AnonymousUser())["read"])

    def test_subscription_does_not_unlock_confidential(self):
        self.subscribe()
        confidential = make_resource("محرمانه", policy=P.CONFIDENTIAL)
        confidential.categories.add(self.category)
        self.assertFalse(self.perms(confidential)["read"])


class GrantAccessTests(AccessTestBase):
    def setUp(self):
        super().setUp()
        self.resource = make_resource("محرمانه", policy=P.CONFIDENTIAL)
        self.resource.categories.add(self.category)

    def test_confidential_is_hidden_without_grant(self):
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 0)
        self.assertEqual(self.client.get(f"/api/resources/{self.resource.id}/").status_code, 404)
        self.client.force_authenticate(None)   # مهمان
        self.assertEqual(self.client.get("/api/resources/").data["count"], 0)
        self.assertEqual(self.client.get(f"/api/resources/{self.resource.id}/").status_code, 404)

    def test_valid_grant_shows_resource_and_only_granted_operation(self):
        self.grant(resource=self.resource, operation="read")
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 1)
        detail = self.client.get(f"/api/resources/{self.resource.id}/")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(
            detail.data["permissions"], {"preview": False, "read": True, "download": False}
        )
        self.assertEqual(detail.data["access_status"], "partial")

    def test_revoked_grant_takes_effect_immediately(self):
        grant = self.grant(resource=self.resource)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 1)
        grant.revoked_at = timezone.now()
        grant.save()
        self.assertEqual(self.client.get("/api/resources/").data["count"], 0)
        self.assertEqual(self.client.get(f"/api/resources/{self.resource.id}/").status_code, 404)

    def test_grant_outside_validity_window_does_not_apply(self):
        self.grant(resource=self.resource, valid_until=self.now - timedelta(seconds=1))
        self.grant(resource=self.resource, valid_from=self.now + timedelta(days=1))
        self.assertFalse(self.perms(self.resource)["read"])

    def test_grant_expiry_moment_is_exact(self):
        end = self.now + timedelta(days=1)
        self.grant(resource=self.resource, valid_until=end)
        self.assertTrue(self.perms(self.resource, now=end - timedelta(seconds=1))["read"])
        self.assertFalse(self.perms(self.resource, now=end)["read"])

    def test_group_grant_applies_to_group_members_only(self):
        group = Group.objects.create(name="پژوهشگران")
        AccessGrant.objects.create(group=group, resource=self.resource, operation="download")
        self.assertFalse(self.perms(self.resource)["download"])
        self.user.groups.add(group)
        perms = self.perms(self.resource)
        self.assertTrue(perms["download"])
        self.assertFalse(perms["read"])

    def test_category_grant_does_not_duplicate_resource_in_list(self):
        second = Category.objects.create(name="سیاست")
        self.resource.categories.add(second)
        self.grant(category=self.category)
        self.grant(category=second)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 1)

    def test_grant_for_another_user_does_not_leak(self):
        other_user = User.objects.create_user("other", "o@example.com", "Str0ng-Pass-123")
        self.grant(resource=self.resource, user=other_user)
        self.assertFalse(self.perms(self.resource)["read"])
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 0)

    def test_preview_stays_false_even_with_preview_grant(self):
        self.grant(resource=self.resource, operation="preview")
        self.assertFalse(self.perms(self.resource)["preview"])

    def test_staff_sees_everything_and_can_read_and_download(self):
        librarian = User.objects.create_user(
            "lib", "l@example.com", "Str0ng-Pass-123", role="librarian")
        perms = self.perms(self.resource, user=librarian)
        self.assertTrue(perms["read"])
        self.assertTrue(perms["download"])
        self.assertFalse(perms["preview"])
        self.client.force_authenticate(librarian)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 1)


class DeletedResourceTests(AccessTestBase):
    def setUp(self):
        super().setUp()
        self.deleted = make_resource("حذف‌شده", policy=P.PUBLIC)
        self.deleted.is_deleted = True
        self.deleted.save()

    def test_deleted_resource_is_not_visible_or_allowed_even_for_staff(self):
        staff_users = [
            User.objects.create_user("lib", "lib@example.com", "Str0ng-Pass-123", role="librarian"),
            User.objects.create_user("adm", "adm@example.com", "Str0ng-Pass-123", role="admin"),
            User.objects.create_superuser("root", "root@example.com", "Str0ng-Pass-123"),
        ]
        for staff in staff_users:
            ctx = AccessContext(staff)
            self.assertFalse(ctx.can_see(self.deleted), staff.username)
            self.assertFalse(ctx.allows(self.deleted, AccessGrant.Operation.READ), staff.username)
            self.assertFalse(ctx.allows(self.deleted, AccessGrant.Operation.DOWNLOAD), staff.username)

    def test_staff_still_sees_drafts(self):
        draft = Resource.objects.create(
            title="پیش‌نویس", status=Resource.Status.DRAFT, access_policy=P.PUBLIC)
        librarian = User.objects.create_user(
            "lib", "lib@example.com", "Str0ng-Pass-123", role="librarian")
        ctx = AccessContext(librarian)
        self.assertTrue(ctx.can_see(draft))
        self.assertTrue(ctx.allows(draft, AccessGrant.Operation.READ))

    def test_deleted_resource_is_hidden_from_staff_list_and_detail(self):
        librarian = User.objects.create_user(
            "lib", "lib@example.com", "Str0ng-Pass-123", role="librarian")
        self.client.force_authenticate(librarian)
        self.assertEqual(self.client.get("/api/resources/").data["count"], 0)
        self.assertEqual(
            self.client.get(f"/api/resources/{self.deleted.id}/").status_code, 404)