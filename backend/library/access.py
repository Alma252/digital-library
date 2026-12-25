from django.db.models import Exists, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from .models import AccessGrant, Category, LibrarianScope, Plan, Resource, Subscription

ADMIN_ROLES = ("admin", "librarian")
P = Resource.AccessPolicy
Op = AccessGrant.Operation
GRANT_ONLY_POLICIES = (P.RESTRICTED, P.CONFIDENTIAL)


def role_of(user):
    return user.effective_role if user.is_authenticated else None


def scope_category_ids_for(user):
    """شناسه‌ی دسته‌های محدوده‌ی کتابدار به‌همراه همه‌ی نوادگان؛ None یعنی بدون محدودیت."""
    scope = LibrarianScope.objects.filter(user=user).first()
    if scope is None:
        return None
    ids = set(scope.categories.values_list("pk", flat=True))
    frontier = set(ids)
    while frontier:
        child_ids = set(
            Category.objects.filter(parent_id__in=frontier).values_list("pk", flat=True)
        )
        new_ids = child_ids - ids
        ids |= new_ids
        frontier = new_ids
    return ids


class AccessContext:
    """مجوزهای یک کاربر را یک‌بار از دیتابیس می‌خواند.

    برای هر درخواست یک نمونه ساخته می‌شود تا در فهرست برای هر منبع کوئری جدا نزنیم.
    کش بین درخواست‌ها نداریم، پس لغو و انقضا از درخواست بعدی اثر می‌کند.
    """

    def __init__(self, user, now=None):
        self.user = user
        self.now = now or timezone.now()
        self.role = role_of(user)
        staff_role = self.role in ADMIN_ROLES
        self.scope_category_ids = (
            scope_category_ids_for(user)
            if self.role == "librarian" and user.pk is not None else None
        )
        self.is_staff = staff_role and self.scope_category_ids is None
        self.is_scoped = staff_role and self.scope_category_ids is not None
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

    def can_manage(self, resource):
        """آیا این کاربر این منبع را مدیریت می‌کند (ویرایش، انتشار، بایگانی، آپلود، استخراج)؟"""
        if resource.is_deleted:
            return False
        if self.is_staff:
            return True
        if not self.is_scoped:
            return False
        if resource.created_by_id is not None and resource.created_by_id == self.user.pk:
            return True
        return bool(self.scope_category_ids & _category_ids(resource))

    def can_see(self, resource):
        """آیا اطلاعات منبع برای این کاربر قابل مشاهده است؟"""
        # منبع حذف‌شده برای هیچ‌کس، حتی مدیر، از مسیر عادی دیده نمی‌شود
        if resource.is_deleted:
            return False
        if self.is_staff or self.can_manage(resource):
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

    def _allows_preview(self, resource):
        """پیش‌نمایش (قرارداد ۲.۲): مستقل بررسی می‌شود، ولی هر کس read یا download دارد پیش‌نمایش هم دارد."""
        if self.is_staff or self.can_manage(resource):
            return True
        if self.allows(resource, Op.READ) or self.allows(resource, Op.DOWNLOAD):
            return True
        if self._has_grant(resource.id, _category_ids(resource), Op.PREVIEW):
            return True
        return resource.access_policy == P.SUBSCRIPTION and self.role is not None

    def allows(self, resource, operation):
        """operation یکی از Op.PREVIEW، Op.READ یا Op.DOWNLOAD است؛ منبع نادیدنی هیچ‌کدام را ندارد."""
        if not self.can_see(resource):
            return False
        if operation == Op.PREVIEW:
            return self._allows_preview(resource)
        if self.can_manage(resource):
            return True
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


def manageable_q(ctx):
    """شرط فیلتر منابعی که این کاربر می‌تواند مدیریت کند."""
    if ctx.is_staff:
        return Q()
    if not ctx.is_scoped:
        return Q(pk__in=[])
    q = Q(created_by_id=ctx.user.pk)
    if ctx.scope_category_ids:
        q |= Q(categories__id__in=ctx.scope_category_ids)
    return q


def manageable_filter_q(user):
    """شرط SQL مدیریت‌شدنی بودن برای فیلتر فهرست، بدون کوئری جدا برای خواندن محدوده.

    مدیر و کتابدار بدون محدوده همه را مدیریت می‌کنند. درخت دسته حداکثر ۳ سطح دارد،
    پس نوادگان با دو سطح پایین‌تر پوشش داده می‌شوند.
    """
    scope = LibrarianScope.objects.filter(user=user)
    in_scope = (
        Q(categories__librarian_scopes__user=user)
        | Q(categories__parent__librarian_scopes__user=user)
        | Q(categories__parent__parent__librarian_scopes__user=user)
    )
    return ~Exists(scope) | Q(created_by_id=user.pk) | in_scope


def visible_resources(ctx):
    """منابعی که can_see برای این کاربر درست است. فهرست‌های حساب شخصی از همین کوئری می‌آیند."""
    return Resource.objects.filter(is_deleted=False).filter(listing_q(ctx)).distinct()


def listing_q(ctx):
    """شرط فیلتر فهرست: منابع مدیریت‌شدنی (هر وضعیتی) و منابع منتشرشده‌ی قابل‌دیدن."""
    if ctx.is_staff:
        return Q()
    visible = visibility_q(ctx) & Q(status=Resource.Status.PUBLISHED)
    if ctx.is_scoped:
        return manageable_q(ctx) | visible
    return visible


def require_manageable(request, resource):
    """نادیدنی ← ۴۰۴؛ دیدنی بدون اجازه‌ی مدیریت ← ۴۰۳."""
    ctx = get_access_context(request)
    if ctx.can_manage(resource):
        return
    if not ctx.can_see(resource):
        raise NotFound()
    raise PermissionDenied()


def category_scope_error(ctx, category_ids):
    """اگر دسته‌ای بیرون از محدوده‌ی کتابدار محدود باشد، خطای فیلد category_ids."""
    if ctx.is_scoped and not set(category_ids) <= ctx.scope_category_ids:
        return {"category_ids": ["دسته‌های انتخاب‌شده خارج از محدوده‌ی مجاز شما هستند."]}
    return None


def get_permissions(ctx, resource):
    return {
        "preview": ctx.allows(resource, Op.PREVIEW),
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