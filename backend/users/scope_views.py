from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from library.audit import log_action
from library.models import Category, LibrarianScope

from .permissions import IsAdmin

User = get_user_model()

LIBRARIAN_ONLY_MESSAGE = "محدوده‌ی کتابدار فقط برای کاربر با نقش کتابدار تعریف می‌شود."
CATEGORY_IDS_MESSAGE = "برخی از شناسه‌های دسته انتخاب‌شده وجود ندارند."


class ScopeUpdateSerializer(serializers.Serializer):
    restricted = serializers.BooleanField(
        error_messages={"invalid": "مقدار restricted باید true یا false باشد."}
    )
    category_ids = serializers.ListField(
        child=serializers.IntegerField(
            error_messages={"invalid": "شناسه‌ی هر دسته باید عدد صحیح باشد."}
        ),
        required=False,
        default=list,
    )


def scope_data(user):
    scope = LibrarianScope.objects.filter(user=user).first()
    if scope is None:
        return {"restricted": False, "categories": []}
    categories = sorted(scope.categories.all(), key=lambda category: (category.name, category.id))
    return {
        "restricted": True,
        "categories": [{"id": category.id, "name": category.name} for category in categories],
    }


class UserScopeView(APIView):
    """حدود اختیار کتابدار: فقط مدیر (بخش ۵ قرارداد)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    http_method_names = ["get", "put", "head", "options"]

    @staticmethod
    def _check_librarian(user):
        if user.effective_role != "librarian":
            raise ValidationError({"non_field_errors": [LIBRARIAN_ONLY_MESSAGE]})

    @staticmethod
    def _failure_note(exc):
        keys = sorted(exc.detail.keys()) if isinstance(exc.detail, dict) else []
        return "رد شد: " + "، ".join(keys)

    @staticmethod
    def _log_failure(request, pk, exc):
        log_action(
            request.user, "user.scope_update", "user", pk, success=False,
            note=UserScopeView._failure_note(exc),
        )

    @staticmethod
    def _apply(request, user, restricted, category_ids):
        scope = LibrarianScope.objects.filter(user=user).first()
        if not restricted:
            if scope is None:
                return False
            scope.delete()
            changed, count = True, 0
        else:
            if scope is None:
                scope = LibrarianScope.objects.create(user=user)
                old_ids = set()
                changed = True
            else:
                old_ids = set(scope.categories.values_list("pk", flat=True))
                changed = old_ids != set(category_ids)
            if set(category_ids) != old_ids:
                scope.categories.set(category_ids)
            count = len(category_ids)
        if changed:
            log_action(
                request.user, "user.scope_update", "user", user.pk,
                note=f"تعداد دسته‌ها: {count}",
            )
        return changed

    def get(self, request, pk):
        user = get_object_or_404(User, pk=pk)
        self._check_librarian(user)
        return Response(scope_data(user))

    def put(self, request, pk):
        serializer = ScopeUpdateSerializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            self._log_failure(request, pk, exc)
            raise

        data = serializer.validated_data
        restricted = data["restricted"]
        category_ids = sorted(set(data["category_ids"])) if restricted else []
        try:
            with transaction.atomic():
                user = get_object_or_404(User.objects.select_for_update(), pk=pk)
                self._check_librarian(user)
                if restricted:
                    existing = set(
                        Category.objects.filter(pk__in=category_ids).values_list("pk", flat=True)
                    )
                    if existing != set(category_ids):
                        raise ValidationError({"category_ids": [CATEGORY_IDS_MESSAGE]})
                self._apply(request, user, restricted, category_ids)
        except ValidationError as exc:
            self._log_failure(request, pk, exc)
            raise
        return Response(scope_data(user))
