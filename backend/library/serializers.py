from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import serializers

from . import access
from .cover_storage import cover_url
from .models import Author, Category, FileVersion, Plan, Resource, Subscription, Tag

User = get_user_model()

class AuthorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Author
        fields = ["id", "name"]


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "name"]


class TagSerializer(serializers.ModelSerializer):
    class Meta:
        model = Tag
        fields = ["id", "name"]

class CategoryLookupSerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "name", "parent"]

class ResourceListSerializer(serializers.ModelSerializer):
    cover_image = serializers.SerializerMethodField()
    authors = AuthorSerializer(many=True, read_only=True)
    categories = CategorySerializer(many=True, read_only=True)
    tags = serializers.SerializerMethodField()
    file_type = serializers.SerializerMethodField()
    access_status = serializers.SerializerMethodField()

    class Meta:
        model = Resource
        fields = [
            "id",
            "title",
            "cover_image",
            "authors",
            "publication_year",
            "calendar",
            "language",
            "categories",
            "tags",
            "file_type",
            "access_status",
            "status",
            "access_policy",
        ]

    def get_cover_image(self, resource):
        return cover_url(resource)

    def get_tags(self, resource):
        # مرتب بر اساس نام؛ با prefetch_related("tags") کوئری اضافه نمی‌زند
        ordered = sorted(resource.tags.all(), key=lambda tag: (tag.name, tag.id))
        return TagSerializer(ordered, many=True).data

    def get_file_type(self, resource):
        return (
            FileVersion.objects
            .filter(file__resource=resource, is_current=True)
            .order_by("-uploaded_at", "-pk")
            .values_list("file__file_type", flat=True)
            .first()
        )
    def get_access_status(self, resource):
        ctx = access.get_access_context(self.context["request"])
        return access.get_access_status(access.get_permissions(ctx, resource))

class ResourceDetailSerializer(ResourceListSerializer):
    permissions = serializers.SerializerMethodField()
    files = serializers.SerializerMethodField()
    class Meta(ResourceListSerializer.Meta):
        fields = ResourceListSerializer.Meta.fields + [
            "publisher",
            "description",
            "keywords",
            "isbn",
            "permissions",
            "files",
            "created_at",
            "updated_at",
        ]
    def get_permissions(self, resource):
        ctx = access.get_access_context(self.context["request"])
        return access.get_permissions(ctx, resource)

    def get_files(self, resource):
        is_staff = access.get_access_context(self.context["request"]).is_staff
        versions = (
            FileVersion.objects
            .filter(file__resource=resource, is_current=True)
            .select_related("file")
            .order_by("file_id")
        )

        return [
            {
                "id": version.file_id,
                "original_name": version.original_name,
                "file_type": version.file.file_type,
                "size": version.size,
                "processing_status": "ready",
                "extraction_status": version.extraction_status,
                "extraction_error": version.extraction_error if is_staff else None,
                "extracted_at": version.extracted_at if is_staff else None,
            }
            for version in versions
        ]


class ResourceWriteSerializer(serializers.ModelSerializer):
    author_ids = serializers.PrimaryKeyRelatedField(
        source="authors",
        queryset=Author.objects.all(),
        many=True,
        required=False,
        write_only=True,
    )
    category_ids = serializers.PrimaryKeyRelatedField(
        source="categories",
        queryset=Category.objects.all(),
        many=True,
        required=False,
        write_only=True,
    )
    tag_ids = serializers.PrimaryKeyRelatedField(
        source="tags",
        queryset=Tag.objects.all(),
        many=True,
        required=False,
        write_only=True,
    )

    class Meta:
        model = Resource
        fields = [
            "title",
            "author_ids",
            "category_ids",
            "tag_ids",
            "publisher",
            "publication_year",
            "calendar",
            "language",
            "description",
            "keywords",
            "isbn",
            "access_policy",
        ]

    def validate_publication_year(self, value):
        if value is not None and not 1 <= value <= 2200:
            raise serializers.ValidationError("سال انتشار نامعتبر است.")
        return value

    def validate(self, attrs):
        year = attrs.get("publication_year", getattr(self.instance, "publication_year", None))
        calendar = attrs.get("calendar", getattr(self.instance, "calendar", ""))
        if year is not None and not calendar:
            raise serializers.ValidationError(
                {"calendar": ["با وارد کردن سال انتشار، نوع تقویم الزامی است."]}
            )
        request = self.context.get("request")
        if request is not None:
            ctx = access.get_access_context(request)
            if "categories" in attrs:
                error = access.category_scope_error(ctx, [category.pk for category in attrs["categories"]])
                if error:
                    raise serializers.ValidationError(error)
            if self.instance is not None and ctx.is_scoped:
                if "categories" in attrs:
                    new_ids = {category.pk for category in attrs["categories"]}
                else:
                    new_ids = {category.pk for category in self.instance.categories.all()}
                still_manageable = (
                    self.instance.created_by_id == request.user.pk
                    or bool(ctx.scope_category_ids & new_ids)
                )
                if not still_manageable:
                    raise serializers.ValidationError(
                        {"category_ids": ["منبع پس از ویرایش باید در محدوده‌ی مجاز شما بماند."]}
                    )
        return attrs


# ---------- طرح‌ها و اشتراک‌ها (بخش ۱ قرارداد ۲.۰) ----------


def effective_status(subscription, now=None):
    """وضعیت مؤثر برای پاسخ: لغوشده لغوشده می‌ماند و لحظه‌ی رسیدن end_date یعنی expired."""
    if subscription.status == Subscription.Status.CANCELLED:
        return Subscription.Status.CANCELLED
    now = now or timezone.now()
    if subscription.status == Subscription.Status.EXPIRED or subscription.end_date <= now:
        return Subscription.Status.EXPIRED
    return Subscription.Status.ACTIVE


class PlanResourceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Resource
        fields = ["id", "title"]


class PlanSerializer(serializers.ModelSerializer):
    categories = CategorySerializer(many=True, read_only=True, source="covered_categories")
    resources = PlanResourceSerializer(many=True, read_only=True, source="covered_resources")

    class Meta:
        model = Plan
        fields = ["id", "name", "duration_days", "description", "is_active", "categories", "resources"]


class PlanWriteSerializer(PlanSerializer):
    category_ids = serializers.PrimaryKeyRelatedField(
        source="covered_categories", queryset=Category.objects.all(), many=True,
        required=False, write_only=True,
    )
    resource_ids = serializers.PrimaryKeyRelatedField(
        source="covered_resources", queryset=Resource.objects.all(), many=True,
        required=False, write_only=True,
    )

    class Meta(PlanSerializer.Meta):
        fields = PlanSerializer.Meta.fields + ["category_ids", "resource_ids"]

    def validate_duration_days(self, value):
        if value <= 0:
            raise serializers.ValidationError("مدت طرح باید عددی مثبت باشد.")
        return value


class SubscriptionUserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "username"]


class PlanBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Plan
        fields = ["id", "name"]


class SubscriptionSerializer(serializers.ModelSerializer):
    user = SubscriptionUserSerializer(read_only=True)
    plan = PlanBriefSerializer(read_only=True)
    status = serializers.SerializerMethodField()

    class Meta:
        model = Subscription
        fields = ["id", "user", "plan", "status", "start_date", "end_date", "created_at"]

    def get_status(self, subscription):
        return effective_status(subscription)


class MeSubscriptionSerializer(serializers.ModelSerializer):
    """اشتراک در پاسخ /auth/me/: بدون اطلاعات کاربر دیگران."""

    plan = PlanBriefSerializer(read_only=True)
    status = serializers.SerializerMethodField()

    class Meta:
        model = Subscription
        fields = ["id", "plan", "status", "start_date", "end_date"]

    def get_status(self, subscription):
        return effective_status(subscription)


class SubscriptionActivateSerializer(serializers.Serializer):
    user_id = serializers.PrimaryKeyRelatedField(source="user", queryset=User.objects.all())
    plan_id = serializers.PrimaryKeyRelatedField(source="plan", queryset=Plan.objects.all())
    request_id = serializers.UUIDField()

    def validate_user_id(self, user):
        if not user.is_active:
            raise serializers.ValidationError("کاربر غیرفعال است؛ فعال‌سازی اشتراک برای این کاربر ممکن نیست.")
        return user

    def validate_plan_id(self, plan):
        if not plan.is_active:
            raise serializers.ValidationError("طرح غیرفعال است؛ فعال‌سازی روی این طرح ممکن نیست.")
        return plan


class SubscriptionRenewSerializer(serializers.Serializer):
    request_id = serializers.UUIDField()
