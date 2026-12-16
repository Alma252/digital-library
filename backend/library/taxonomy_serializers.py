from rest_framework import serializers

from .models import Category, Tag
from .text_normalize import normalize_fa

MAX_DEPTH = 3
NAME_MAX = 100
NAME_TAKEN = "این نام قبلاً ثبت شده است (فاصله، نیم‌فاصله و املای «ی/ي» و «ک/ك» تفاوتی ایجاد نمی‌کند)."
NAME_INVALID = "نام باید حداقل یک حرف یا رقم معتبر داشته باشد."


def name_conflicts(model, name, exclude_pk=None):
    """یکتایی بعد از نرمال‌سازی فارسی؛ جدول‌ها کوچک‌اند و مقایسه در پایتون انجام می‌شود."""
    key = normalize_fa(name)
    queryset = model.objects.all()
    if exclude_pk is not None:
        queryset = queryset.exclude(pk=exclude_pk)
    return any(
        normalize_fa(existing) == key
        for existing in queryset.values_list("name", flat=True)
    )


class _NameMixin:
    model = None

    def validate_name(self, value):
        if not normalize_fa(value):
            raise serializers.ValidationError(NAME_INVALID)
        instance = self.context.get("instance")
        if name_conflicts(self.model, value, instance.pk if instance else None):
            raise serializers.ValidationError(NAME_TAKEN)
        return value


class CategoryWriteSerializer(_NameMixin, serializers.Serializer):
    model = Category
    name = serializers.CharField(max_length=NAME_MAX)
    parent_id = serializers.PrimaryKeyRelatedField(
        source="parent",
        queryset=Category.objects.all(),
        required=False,
        allow_null=True,
        error_messages={
            "does_not_exist": "دسته‌ی والد پیدا نشد.",
            "incorrect_type": "شناسه‌ی والد نامعتبر است.",
        },
    )

    def validate(self, attrs):
        parent = attrs.get("parent")
        if parent is None:
            return attrs
        instance = self.context.get("instance")
        parent_of = dict(Category.objects.values_list("pk", "parent_id"))
        children_of = {}
        for pk, parent_pk in parent_of.items():
            children_of.setdefault(parent_pk, []).append(pk)

        def depth(pk):
            seen, level = set(), 0
            while pk is not None and pk not in seen:
                seen.add(pk)
                level += 1
                pk = parent_of.get(pk)
            return level

        def height(pk, path=()):
            kids = [kid for kid in children_of.get(pk, []) if kid not in path]
            return 1 + max((height(kid, path + (pk,)) for kid in kids), default=0)

        if instance is not None:
            walker, seen = parent.pk, set()
            while walker is not None and walker not in seen:
                if walker == instance.pk:
                    raise serializers.ValidationError(
                        {"parent_id": ["دسته نمی‌تواند والد خودش یا یکی از زیردسته‌هایش باشد."]}
                    )
                seen.add(walker)
                walker = parent_of.get(walker)

        deepest = depth(parent.pk) + (height(instance.pk) if instance is not None else 1)
        if deepest > MAX_DEPTH:
            raise serializers.ValidationError(
                {"parent_id": [f"درخت دسته‌ها حداکثر {MAX_DEPTH} سطح می‌تواند باشد."]}
            )
        return attrs


class TagWriteSerializer(_NameMixin, serializers.Serializer):
    model = Tag
    name = serializers.CharField(max_length=NAME_MAX)


class CategoryPanelSerializer(serializers.ModelSerializer):
    parent = serializers.SerializerMethodField()
    children_count = serializers.IntegerField(read_only=True)
    resources_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Category
        fields = ["id", "name", "parent", "children_count", "resources_count"]

    def get_parent(self, category):
        if category.parent_id is None:
            return None
        return {"id": category.parent_id, "name": category.parent.name}


class TagPanelSerializer(serializers.ModelSerializer):
    resources_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Tag
        fields = ["id", "name", "resources_count"]
