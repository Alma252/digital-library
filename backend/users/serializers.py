from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers
from .models import User


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, validators=[validate_password])

    class Meta:
        model = User
        fields = ["id", "username", "email", "password", "role"]
        read_only_fields = ["id", "role"]
        extra_kwargs = {"username": {"min_length": 3}}

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)  # نقش همیشه user است


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField()


class ChangePasswordSerializer(serializers.Serializer):
    old_password = serializers.CharField()
    new_password = serializers.CharField(validators=[validate_password])


class MeSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="effective_role", read_only=True)
    subscriptions = serializers.SerializerMethodField()
    has_avatar = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "username", "email", "role", "subscriptions", "display_name", "has_avatar"]

    def get_has_avatar(self, user):
        from .avatar_storage import is_avatar_key

        return is_avatar_key(user.avatar)

    def get_subscriptions(self, user):
        """فقط اشتراک‌های خود کاربر، تازه‌ترین اول، حداکثر ۱۰ (بخش ۱ قرارداد ۲.۰)."""
        from library.models import Subscription
        from library.serializers import MeSubscriptionSerializer

        queryset = (
            Subscription.objects.filter(user=user)
            .select_related("plan")
            .order_by("-created_at", "-id")[:10]
        )
        return MeSubscriptionSerializer(queryset, many=True).data


class MeUpdateSerializer(serializers.Serializer):
    display_name = serializers.CharField(allow_blank=True, max_length=50, trim_whitespace=True)


class RegisterResponseSerializer(MeSerializer):
    """پاسخ ثبت‌نام: طبق قرارداد فقط چهار فیلد، بدون subscriptions."""

    class Meta(MeSerializer.Meta):
        fields = ["id", "username", "email", "role"]
        read_only_fields = ["id", "role"]