from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from library.models import LibrarianScope

User = get_user_model()

# ساخت یا ارتقا به مدیر از این مسیر ممکن نیست (بخش ۳ قرارداد ۲.۰)
ASSIGNABLE_ROLES = [("librarian", "کتابدار"), ("user", "کاربر عادی")]
ROLE_ERROR = {"invalid_choice": "نقش باید librarian یا user باشد؛ ساخت یا ارتقا به مدیر از این مسیر ممکن نیست."}


class UserAdminSerializer(serializers.ModelSerializer):
    # superuser همیشه admin نمایش داده می‌شود
    role = serializers.CharField(source="effective_role", read_only=True)
    scope_restricted = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id", "username", "email", "role", "is_active", "date_joined", "last_login",
            "scope_restricted",
        ]

    def get_scope_restricted(self, user):
        if user.effective_role != "librarian":
            return None
        return LibrarianScope.objects.filter(user=user).exists()


class UserCreateSerializer(serializers.Serializer):
    username = serializers.CharField(
        min_length=3,
        max_length=150,
        validators=[
            UnicodeUsernameValidator(
                message="نام کاربری فقط می‌تواند شامل حروف، ارقام و @ . + - _ باشد."
            ),
            UniqueValidator(
                queryset=User.objects.all(), message="این نام کاربری قبلاً ثبت شده است."
            ),
        ],
    )
    email = serializers.EmailField(
        validators=[
            UniqueValidator(
                queryset=User.objects.all(), lookup="iexact",
                message="این ایمیل قبلاً ثبت شده است.",
            )
        ]
    )
    password = serializers.CharField(write_only=True)
    role = serializers.ChoiceField(
        choices=ASSIGNABLE_ROLES, default="user", error_messages=ROLE_ERROR
    )

    def validate(self, attrs):
        # رمز با اطلاعات کاربر سنجیده می‌شود (شباهت به نام کاربری و ایمیل)
        candidate = User(username=attrs["username"], email=attrs["email"])
        try:
            validate_password(attrs["password"], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)})
        return attrs

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


class UserUpdateSerializer(serializers.Serializer):
    role = serializers.ChoiceField(
        choices=ASSIGNABLE_ROLES, required=False, error_messages=ROLE_ERROR
    )
    is_active = serializers.BooleanField(
        required=False,
        error_messages={"invalid": "مقدار is_active باید true یا false باشد."},
    )

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError(
                {"non_field_errors": ["حداقل یکی از role یا is_active باید ارسال شود."]}
            )
        return attrs
