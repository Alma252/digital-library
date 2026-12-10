from django.db.models import Q
from django.utils import timezone

from .models import AccessGrant, Plan, Resource, Subscription

ADMIN_ROLES = ("admin", "librarian")
P = Resource.AccessPolicy
Op = AccessGrant.Operation
GRANT_ONLY_POLICIES = (P.RESTRICTED, P.CONFIDENTIAL)


def role_of(user):
    return user.effective_role if user.is_authenticated else None


class AccessContext:
    """مجوزهای یک کاربر را یک‌بار از دیتابیس می‌خواند.

    برای هر درخواست یک نمونه ساخته می‌شود تا در فهرست برای هر منبع کوئری جدا نزنیم.
    کش بین درخواست‌ها نداریم، پس لغو و انقضا از درخواست بعدی اثر می‌کند.
    """

    def __init__(self, user, now=None):
        self.user = user
        self.now = now or timezone.now()
        self.role = role_of(user)
        self.is_staff = self.role in ADMIN_ROLES
        self.sub_resource_ids = set()
        self.sub_category_ids = set()
        self.grants = []  # (resource_id, category_id, operation)
        # کاربر ذخیره‌نشده (مثلاً در تست) اشتراک یا مجوزی ندارد
        if self.role is not None and not self.is_staff and self.user.pk is not None:
            self._load_subscriptions()
            self._load_grants()

    def _load_subscriptions(self):
        plan_ids = list(
            Subscription.objects.filter(
                user=self.user,
                status=Subscription.Status.ACTIVE,
                start_date__lte=self.now,
                end_date__gt=self.now,      # لحظه رسیدن به تاریخ پایان، منقضی است
                plan__is_active=True,
            ).values_list("plan_id", flat=True)
        )
        if not plan_ids:
            return
        self.sub_resource_ids = set(
            Plan.covered_resources.through.objects.filter(plan_id__in=plan_ids)
            .values_list("resource_id", flat=True)
        )
        self.sub_category_ids = set(
            Plan.covered_categories.through.objects.filter(plan_id__in=plan_ids)
            .values_list("category_id", flat=True)
        )

    def _load_grants(self):
        group_ids = list(self.user.groups.values_list("id", flat=True))
        grants = (
            AccessGrant.objects.filter(Q(user=self.user) | Q(group_id__in=group_ids))
            .filter(revoked_at__isnull=True)
            .filter(Q(valid_from__isnull=True) | Q(valid_from__lte=self.now))
            .filter(Q(valid_until__isnull=True) | Q(valid_until__gt=self.now))
        )
        self.grants = list(grants.values_list("resource_id", "category_id", "operation"))

    # --- بررسی‌ها ---

    def _has_grant(self, resource_id, category_ids, operation=None):
        for grant_resource, grant_category, grant_operation in self.grants:
            if operation is not None and grant_operation != operation:
                continue
            if grant_resource == resource_id or (
                grant_category is not None and grant_category in category_ids
            ):
                return True
        return False

    def _has_subscription(self, resource_id, category_ids):
        return resource_id in self.sub_resource_ids or bool(category_ids & self.sub_category_ids)

    def can_see(self, resource):
        """آیا اطلاعات منبع برای این کاربر قابل مشاهده است؟"""
        # منبع حذف‌شده برای هیچ‌کس، حتی مدیر، از مسیر عادی دیده نمی‌شود
        if resource.is_deleted:
            return False
        if self.is_staff:
            return True
        if resource.status != Resource.Status.PUBLISHED:
            return False
        policy = resource.access_policy
        if policy == P.PUBLIC:
            return True
        if policy in (P.REGISTERED, P.SUBSCRIPTION):
            return self.role is not None
        if policy in GRANT_ONLY_POLICIES:
            return self.role is not None and self._has_grant(resource.id, _category_ids(resource))
        return False

    def allows(self, resource, operation):
        """operation یکی از Op.READ یا Op.DOWNLOAD است. preview در اسپرینت ۱ همیشه ممنوع است."""
        if operation == Op.PREVIEW or not self.can_see(resource):
            return False
        if self.is_staff:
            return True
        category_ids = _category_ids(resource)
        if self._has_grant(resource.id, category_ids, operation):
            return True
        policy = resource.access_policy
        if policy == P.PUBLIC:
            return True
        if policy == P.REGISTERED:
            return self.role is not None
        if policy == P.SUBSCRIPTION:
            return self.role is not None and self._has_subscription(resource.id, category_ids)
        return False  # restricted / confidential فقط با مجوز اختصاصی (بالا بررسی شد)


def _category_ids(resource):
    return {category.id for category in resource.categories.all()}


def get_access_context(request):
    """یک AccessContext برای هر درخواست."""
    ctx = getattr(request, "_access_ctx", None)
    if ctx is None:
        ctx = AccessContext(request.user)
        request._access_ctx = ctx
    return ctx


def visibility_q(ctx):
    """شرط فیلتر فهرست منابع. وضعیت انتشار و حذف‌شدن جدا در view فیلتر می‌شود."""
    if ctx.is_staff:
        return Q()
    q = Q(access_policy=P.PUBLIC)
    if ctx.role is not None:
        q |= Q(access_policy__in=[P.REGISTERED, P.SUBSCRIPTION])
        grant_resource_ids = {r for r, _, _ in ctx.grants if r is not None}
        grant_category_ids = {c for _, c, _ in ctx.grants if c is not None}
        if grant_resource_ids:
            q |= Q(access_policy__in=GRANT_ONLY_POLICIES, id__in=grant_resource_ids)
        if grant_category_ids:
            q |= Q(access_policy__in=GRANT_ONLY_POLICIES, categories__id__in=grant_category_ids)
    return q


def get_permissions(ctx, resource):
    return {
        "preview": False,   # اسپرینت ۱
        "read": ctx.allows(resource, Op.READ),
        "download": ctx.allows(resource, Op.DOWNLOAD),
    }


def get_access_status(perms):
    operations = (perms["read"], perms["download"])
    if all(operations):
        return "full"
    if any(operations):
        return "partial"
    return "none"

def operation_q(ctx, operation):
    """Condition for an already visible resource, matching AccessContext.allows."""
    if ctx.is_staff:
        return Q(pk__isnull=False)
    condition = Q(access_policy=P.PUBLIC)
    if ctx.role is None:
        return condition
    condition |= Q(access_policy=P.REGISTERED)
    for resource_id, category_id, grant_operation in ctx.grants:
        if grant_operation == operation:
            if resource_id is not None:
                condition |= Q(pk=resource_id)
            if category_id is not None:
                condition |= Q(categories__id=category_id)
    subscription = Q(pk__in=ctx.sub_resource_ids) | Q(categories__id__in=ctx.sub_category_ids)
    return condition | (Q(access_policy=P.SUBSCRIPTION) & subscription)
