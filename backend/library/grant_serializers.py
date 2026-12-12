from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework import serializers

from .models import AccessGrant, Category, Resource

User = get_user_model()


def grant_state(grant, now=None):
    """وضعیت مجوز؛ هم‌خوان با access.py: در لحظه‌ی valid_until مجوز منقضی است."""
    now = now or timezone.now()
    if grant.revoked_at is not None:
        return "revoked"
    if grant.valid_until is not None and grant.valid_until <= now:
        return "expired"
    if grant.valid_from is not None and grant.valid_from > now:
        return "scheduled"
    return "active"


class GrantSerializer(serializers.ModelSerializer):
    grantee = serializers.SerializerMethodField()
    target = serializers.SerializerMethodField()
    state = serializers.SerializerMethodField()
    granted_by = serializers.SerializerMethodField()

    class Meta:
        model = AccessGrant
        fields = [
            "id", "grantee", "target", "operation", "valid_from", "valid_until",
            "revoked_at", "state", "granted_by", "created_at",
        ]

    def get_grantee(self, grant):
        if grant.user_id:
            return {"type": "user", "id": grant.user_id, "name": grant.user.username}
        return {"type": "group", "id": grant.group_id, "name": grant.group.name}

    def get_target(self, grant):
        if grant.resource_id:
            return {"type": "resource", "id": str(grant.resource_id), "name": grant.resource.title}
        return {"type": "category", "id": grant.category_id, "name": grant.category.name}

    def get_state(self, grant):
        return grant_state(grant)

    def get_granted_by(self, grant):
        if grant.granted_by_id is None:
            return None
        return {"id": grant.granted_by_id, "username": grant.granted_by.username}


def _related(source, queryset, label):
    return serializers.PrimaryKeyRelatedField(
        source=source, queryset=queryset, required=False, allow_null=True,
        error_messages={
            "does_not_exist": f"{label} پیدا نشد.",
            "incorrect_type": f"شناسه {label} نامعتبر است.",
        },
    )


class GrantCreateSerializer(serializers.Serializer):
    user_id = _related("user", User.objects.all(), "کاربر")
    group_id = _related("group", Group.objects.all(), "گروه")
    category_id = _related("category", Category.objects.all(), "دسته")
    # شناسه منبع UUID است؛ جست‌وجو را خودمان انجام می‌دهیم تا شناسه‌ی بد خطای ۵۰۰ ندهد.
    resource_id = serializers.UUIDField(
        source="resource", required=False, allow_null=True,
        error_messages={"invalid": "شناسه منبع نامعتبر است."},
    )
    operation = serializers.ChoiceField(
        choices=AccessGrant.Operation.choices,
        error_messages={"invalid_choice": "عملیات باید view_info، preview، read یا download باشد."},
    )
    valid_from = serializers.DateTimeField(required=False, allow_null=True)
    valid_until = serializers.DateTimeField(required=False, allow_null=True)

    def validate_resource_id(self, value):
        if value is None:
            return None
        resource = Resource.objects.filter(pk=value, is_deleted=False).first()
        if resource is None:
            raise serializers.ValidationError("منبع پیدا نشد.")
        return resource

    def validate(self, attrs):
        problems = []
        if (attrs.get("user") is not None) == (attrs.get("group") is not None):
            problems.append("دقیقاً یکی از user_id و group_id باید ارسال شود.")
        if (attrs.get("resource") is not None) == (attrs.get("category") is not None):
            problems.append("دقیقاً یکی از resource_id و category_id باید ارسال شود.")
        if problems:
            raise serializers.ValidationError({"non_field_errors": problems})

        valid_from = attrs.get("valid_from")
        valid_until = attrs.get("valid_until")
        if valid_until is not None:
            if valid_until <= timezone.now():
                raise serializers.ValidationError(
                    {"valid_until": ["پایان اعتبار باید در آینده باشد."]}
                )
            if valid_from is not None and valid_until <= valid_from:
                raise serializers.ValidationError(
                    {"valid_until": ["پایان اعتبار باید بعد از شروع اعتبار باشد."]}
                )
        return attrs
