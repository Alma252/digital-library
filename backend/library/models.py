import uuid
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVectorField

class Author(models.Model):
    name = models.CharField(max_length=255, unique=True)

    def __str__(self):
        return self.name


class Category(models.Model):
    name = models.CharField(max_length=255, unique=True)
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="children"
    )

    def __str__(self):
        return self.name


class Resource(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "پیش‌نویس"
        PUBLISHED = "published", "منتشرشده"
        ARCHIVED = "archived", "بایگانی‌شده"

    class AccessPolicy(models.TextChoices):
        PUBLIC = "public", "عمومی"
        REGISTERED = "registered", "کاربران ثبت‌نام‌شده"
        SUBSCRIPTION = "subscription", "طرح اشتراک"
        RESTRICTED = "restricted", "اختصاصی"
        CONFIDENTIAL = "confidential", "محرمانه"

    class Calendar(models.TextChoices):
        SHAMSI = "shamsi", "شمسی"
        GREGORIAN = "gregorian", "میلادی"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=500)
    authors = models.ManyToManyField(Author, blank=True, related_name="resources")
    publisher = models.CharField(max_length=255, blank=True)
    publication_year = models.PositiveIntegerField(null=True, blank=True)
    calendar = models.CharField(
        max_length=10, choices=Calendar.choices, blank=True
    )
    language = models.CharField(max_length=10, blank=True)
    categories = models.ManyToManyField(Category, blank=True, related_name="resources")
    keywords = models.CharField(max_length=500, blank=True)
    description = models.TextField(blank=True)
    isbn = models.CharField(max_length=20, blank=True)
    cover_image = models.CharField(max_length=500, blank=True)

    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    access_policy = models.CharField(
        max_length=20, choices=AccessPolicy.choices, blank=True
    )

    is_deleted = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="created_resources"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    tags = models.ManyToManyField("Tag", blank=True, related_name="resources")
    search_text = models.TextField(blank=True, default="")
    search_vector = SearchVectorField(null=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [GinIndex(fields=["search_vector"], name="resource_search_vector_gin")]

    def __str__(self):
        return self.title

class ResourceFile(models.Model):
    resource = models.ForeignKey(Resource, on_delete=models.CASCADE, related_name="files")
    file_type = models.CharField(max_length=10, choices=[("pdf", "PDF"), ("epub", "EPUB")])
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.resource_id} ({self.file_type})"


class FileVersion(models.Model):
    file = models.ForeignKey(ResourceFile, on_delete=models.CASCADE, related_name="versions")
    stored_path = models.CharField(max_length=500)
    original_name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64, db_index=True)
    is_current = models.BooleanField(default=True)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="uploaded_versions"
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.original_name} ({self.sha256[:8]})"

    class ExtractionStatus(models.TextChoices):
        PENDING = "pending", "در صف"
        PROCESSING = "processing", "در حال پردازش"
        DONE = "done", "انجام شد"
        FAILED = "failed", "ناموفق"
        NO_TEXT = "no_text", "بدون متن قابل استخراج"

    extraction_status = models.CharField(
        max_length=12, choices=ExtractionStatus.choices,
        default=ExtractionStatus.PENDING, db_index=True,
    )
    extraction_error = models.CharField(max_length=200, blank=True)
    extraction_started_at = models.DateTimeField(null=True, blank=True)
    extracted_at = models.DateTimeField(null=True, blank=True)


class Plan(models.Model):
    name = models.CharField(max_length=255, unique=True)
    duration_days = models.PositiveIntegerField()  # مدت باید مثبت باشد
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    covered_categories = models.ManyToManyField(Category, blank=True, related_name="plans")
    covered_resources = models.ManyToManyField(Resource, blank=True, related_name="plans")

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(duration_days__gt=0), name="plan_duration_positive"
            )
        ]

    def __str__(self):
        return self.name


class Subscription(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active", "فعال"
        EXPIRED = "expired", "منقضی"
        CANCELLED = "cancelled", "لغو شده"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subscriptions"
    )
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="subscriptions")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    start_date = models.DateTimeField()
    end_date = models.DateTimeField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(end_date__gt=models.F("start_date")), name="subscription_end_after_start"
            ),
            models.UniqueConstraint(
                fields=["user", "plan"],
                condition=Q(status="active"),
                name="one_active_subscription_per_user_plan",
            ),
        ]


    def __str__(self):
        return f"{self.user_id} - {self.plan_id} ({self.status})"


class AccessGrant(models.Model):
    """مجوز اختصاصی: کاربر یا گروه مقصد، منبع یا دسته، نوع عملیات، بازه اعتبار."""

    class Operation(models.TextChoices):
        VIEW_INFO = "view_info", "مشاهده اطلاعات"
        PREVIEW = "preview", "پیش‌نمایش"
        READ = "read", "مطالعه آنلاین"
        DOWNLOAD = "download", "دانلود"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.CASCADE, related_name="access_grants",
    )
    group = models.ForeignKey(
        "auth.Group", null=True, blank=True, on_delete=models.CASCADE, related_name="access_grants"
    )
    resource = models.ForeignKey(
        Resource, null=True, blank=True, on_delete=models.CASCADE, related_name="access_grants"
    )
    category = models.ForeignKey(
        Category, null=True, blank=True, on_delete=models.CASCADE, related_name="access_grants"
    )
    operation = models.CharField(max_length=20, choices=Operation.choices)
    valid_from = models.DateTimeField(null=True, blank=True)
    valid_until = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)  # لغو، بدون حذف سابقه
    granted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            # دقیقاً یکی از کاربر یا گروه
            models.CheckConstraint(
                condition=(Q(user__isnull=False, group__isnull=True)
                           | Q(user__isnull=True, group__isnull=False)),
                name="grant_exactly_one_grantee",
            ),
            # دقیقاً یکی از منبع یا دسته
            models.CheckConstraint(
                condition=(Q(resource__isnull=False, category__isnull=True)
                           | Q(resource__isnull=True, category__isnull=False)),
                name="grant_exactly_one_target",
            ),

            # اگر هر دو تاریخ وارد شده‌اند، پایان باید بعد از شروع باشد
            models.CheckConstraint(
                condition=(
                        Q(valid_from__isnull=True)
                        | Q(valid_until__isnull=True)
                        | Q(valid_until__gt=models.F("valid_from"))
                ),
                name="grant_valid_until_after_valid_from",
            ),
        ]


class ActivityLog(models.Model):
    """سابقه عملیات حساس. رمز، توکن و متن فایل محرمانه هرگز اینجا ذخیره نمی‌شود."""

    class Result(models.TextChoices):
        SUCCESS = "success", "موفق"
        FAILURE = "failure", "ناموفق"

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="activity_logs"
    )
    action = models.CharField(max_length=100)       # مثلاً resource.publish
    target_type = models.CharField(max_length=50, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    result = models.CharField(max_length=10, choices=Result.choices)
    note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)  # زمان سرور

    class Meta:
        ordering = ["-created_at"]


class Tag(models.Model):
    name = models.CharField(max_length=100, unique=True)

    def __str__(self):
        return self.name


class FileText(models.Model):
    """متن استخراج‌شده از یک نسخه فایل."""

    version = models.OneToOneField(FileVersion, on_delete=models.CASCADE, related_name="extracted")
    text = models.TextField()                       # متن اصلی، بدون تغییر
    normalized_text = models.TextField()            # فقط برای جست‌وجو
    search_vector = SearchVectorField(null=True)
    char_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [GinIndex(fields=["search_vector"], name="filetext_search_vector_gin")]


class SubscriptionOperation(models.Model):
    """سابقه عملیات اشتراک؛ request_id یکتا جلوی فعال‌سازی و تمدید تکراری را می‌گیرد."""

    class Kind(models.TextChoices):
        ACTIVATE = "activate", "فعال‌سازی"
        RENEW = "renew", "تمدید"
        CANCEL = "cancel", "لغو"

    subscription = models.ForeignKey(Subscription, on_delete=models.CASCADE, related_name="operations")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    request_id = models.UUIDField(default=uuid.uuid4, unique=True)
    performed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    previous_end_date = models.DateTimeField(null=True, blank=True)
    new_end_date = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class UsageEvent(models.Model):
    """رویداد استفاده برای گزارش‌ها. مشاهده صفحه و دانلود موفق عمداً جدا هستند."""

    class Kind(models.TextChoices):
        PAGE_VIEW = "page_view", "مشاهده صفحه منبع"
        READ = "read", "مطالعه آنلاین"
        DOWNLOAD = "download", "دانلود"

    resource = models.ForeignKey(Resource, on_delete=models.CASCADE, related_name="usage_events")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="usage_events",
    )
    kind = models.CharField(max_length=12, choices=Kind.choices)
    success = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=["resource", "kind", "created_at"], name="usage_resource_kind_idx"),
            models.Index(fields=["kind", "success", "created_at"], name="usage_kind_success_idx"),
        ]


class Favorite(models.Model):
    """علاقه‌مندی کاربر. منبع نادیدنی در پاسخ‌ها نمی‌آید ولی ردیف پاک نمی‌شود."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="favorites"
    )
    resource = models.ForeignKey(Resource, on_delete=models.CASCADE, related_name="favorites")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "resource"], name="unique_favorite_per_user"),
        ]


class ReadingProgress(models.Model):
    """وضعیت مطالعه‌ای که خود کاربر انتخاب می‌کند."""

    class Status(models.TextChoices):
        READING = "reading", "در حال مطالعه"
        COMPLETED = "completed", "مطالعه‌شده"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reading_progress"
    )
    resource = models.ForeignKey(Resource, on_delete=models.CASCADE, related_name="reading_progress")
    status = models.CharField(max_length=12, choices=Status.choices)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "resource"], name="unique_reading_per_user"),
        ]


class PersonalList(models.Model):
    """فهرست شخصی کاربر. نام ذخیره‌شده عوض نمی‌شود؛ یکتایی روی name_key است."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="personal_lists"
    )
    name = models.CharField(max_length=100)
    name_key = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "name_key"], name="unique_personal_list_name"),
        ]


class SavedSearch(models.Model):
    """جست‌وجوی ذخیره‌شده‌ی کاربر. فقط پارامترها نگه داشته می‌شود، نه نتیجه."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="saved_searches"
    )
    name = models.CharField(max_length=100)
    name_key = models.CharField(max_length=100)
    query = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "name_key"], name="unique_saved_search_name"),
        ]


class PersonalListItem(models.Model):
    personal_list = models.ForeignKey(PersonalList, on_delete=models.CASCADE, related_name="items")
    resource = models.ForeignKey(Resource, on_delete=models.CASCADE, related_name="personal_list_items")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["personal_list", "resource"], name="unique_personal_list_item"),
        ]


class LibrarianScope(models.Model):
    """محدوده‌ی مدیریت کتابدار: دسته‌های مجاز (با نوادگان). نبودن ردیف یعنی بدون محدودیت."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="librarian_scope"
    )
    categories = models.ManyToManyField(Category, blank=True, related_name="librarian_scopes")

    def __str__(self):
        return f"Scope of {self.user_id}"