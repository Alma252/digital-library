from django.db import connection, transaction
from django.db.models import Count, Q
from django.http import Http404
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from users.permissions import IsAdmin

from .audit import log_action
from .models import AccessGrant, Category, Plan, Resource, Tag
from .serializers import TagSerializer
from .taxonomy_serializers import (
    CategoryPanelSerializer,
    CategoryWriteSerializer,
    TagPanelSerializer,
    TagWriteSerializer,
)
from .text_normalize import normalize_fa
from .views import ResourcePagination

CATEGORY_LOCK = 7301
TAG_LOCK = 7302
TAG_LOOKUP_LIMIT = 50


class InUse(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "in_use"
    default_detail = "این مورد در حال استفاده است و حذف نمی‌شود."

    def __init__(self, detail=None, **extra):
        super().__init__(detail=detail)
        self.extra = extra


def _lock(key):
    """ساخت و تغییر نام هم‌زمان پشت سر هم اجرا می‌شود تا نام تکراری ساخته نشود."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [key])


def _filter_by_name(model, queryset, search):
    key = normalize_fa(search)
    ids = [
        pk for pk, name in model.objects.values_list("pk", "name")
        if key in normalize_fa(name)
    ]
    return queryset.filter(pk__in=ids)


def librarian_scope_count(category):
    # محدوده‌ی کتابدار در کارت B14 (قدم ۲۴) ساخته می‌شود و این تابع آن‌جا پر می‌شود.
    return 0


class TagLookupViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """فهرست عمومی برچسب برای فرم منبع: آرایه‌ی ساده، حداکثر ۵۰ مورد."""

    serializer_class = TagSerializer
    permission_classes = [AllowAny]
    pagination_class = None

    def get_queryset(self):
        queryset = Tag.objects.order_by("name", "id")
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            queryset = _filter_by_name(Tag, queryset, search)
        return queryset[:TAG_LOOKUP_LIMIT]


class TaxonomyPanelViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """پایه‌ی مشترک پنل دسته‌بندی و برچسب: فقط مدیر (بخش ۱ قرارداد ۲.۱)."""

    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = ResourcePagination
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    model = None
    kind = ""
    lock_key = 0
    write_serializer_class = None

    def annotated_queryset(self):
        raise NotImplementedError

    def build(self, data):
        raise NotImplementedError

    def apply(self, obj, data):
        raise NotImplementedError

    def check_deletable(self, obj):
        raise NotImplementedError

    def get_queryset(self):
        queryset = self.annotated_queryset().order_by("name", "id")
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            queryset = _filter_by_name(self.model, queryset, search)
        return queryset

    def _read(self, pk):
        return self.serializer_class(self.annotated_queryset().get(pk=pk)).data

    def _locked_or_404(self, pk):
        # شناسه‌ی غیرعددی هم ۴۰۴ می‌گیرد، نه خطای ۵۰۰.
        try:
            pk = int(pk)
        except (TypeError, ValueError):
            raise Http404
        return get_object_or_404(self.model.objects.select_for_update(), pk=pk)

    @staticmethod
    def _error_keys(exc):
        keys = sorted(exc.detail.keys()) if isinstance(exc.detail, dict) else []
        return "فیلدهای نامعتبر: " + "، ".join(keys)

    def create(self, request, *args, **kwargs):
        serializer = self.write_serializer_class(data=request.data, context={"instance": None})
        try:
            with transaction.atomic():
                _lock(self.lock_key)
                serializer.is_valid(raise_exception=True)
                obj = self.build(serializer.validated_data)
                log_action(
                    request.user, f"{self.kind}.create", self.kind, obj.pk, note=f"نام: {obj.name}"
                )
        except ValidationError as exc:
            # ثبت شکست بیرون از تراکنش؛ فقط نام فیلدها، نه مقدار ورودی
            log_action(
                request.user, f"{self.kind}.create", self.kind, "",
                success=False, note=self._error_keys(exc),
            )
            raise
        return Response(self._read(obj.pk), status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        pk = self.kwargs["pk"]
        try:
            with transaction.atomic():
                _lock(self.lock_key)
                obj = self._locked_or_404(pk)
                serializer = self.write_serializer_class(
                    data=request.data, partial=True, context={"instance": obj}
                )
                serializer.is_valid(raise_exception=True)
                changes = self.apply(obj, serializer.validated_data)
                if changes:
                    log_action(
                        request.user, f"{self.kind}.update", self.kind, obj.pk,
                        note="؛ ".join(changes)[:480],
                    )
        except ValidationError as exc:
            log_action(
                request.user, f"{self.kind}.update", self.kind, pk,
                success=False, note=self._error_keys(exc),
            )
            raise
        return Response(self._read(obj.pk))

    def destroy(self, request, *args, **kwargs):
        pk = self.kwargs["pk"]
        try:
            with transaction.atomic():
                obj = self._locked_or_404(pk)
                note = self.check_deletable(obj)
                name = obj.name
                obj.delete()
                log_action(
                    request.user, f"{self.kind}.delete", self.kind, pk,
                    note=f"نام: {name}" + (f"؛ {note}" if note else ""),
                )
        except InUse:
            log_action(
                request.user, f"{self.kind}.delete", self.kind, pk,
                success=False, note="حذف رد شد: در حال استفاده است",
            )
            raise
        return Response(status=status.HTTP_204_NO_CONTENT)


class CategoryPanelViewSet(TaxonomyPanelViewSet):
    serializer_class = CategoryPanelSerializer
    write_serializer_class = CategoryWriteSerializer
    model = Category
    kind = "category"
    lock_key = CATEGORY_LOCK

    def annotated_queryset(self):
        return Category.objects.select_related("parent").annotate(
            children_count=Count("children", distinct=True),
            resources_count=Count(
                "resources", filter=Q(resources__is_deleted=False), distinct=True
            ),
        )

    def build(self, data):
        return Category.objects.create(name=data["name"], parent=data.get("parent"))

    def apply(self, obj, data):
        changes, fields = [], []
        if "name" in data and data["name"] != obj.name:
            changes.append(f"نام: {obj.name} → {data['name']}")
            obj.name = data["name"]
            fields.append("name")
        if "parent" in data:
            new_parent = data["parent"]
            new_id = new_parent.pk if new_parent is not None else None
            if new_id != obj.parent_id:
                old = obj.parent.name if obj.parent_id else "بدون والد"
                new = new_parent.name if new_parent is not None else "بدون والد"
                changes.append(f"والد: {old} → {new}")
                obj.parent = new_parent
                fields.append("parent")
        if fields:
            obj.save(update_fields=fields)
        return changes

    def check_deletable(self, obj):
        usage = {
            "children": Category.objects.filter(parent=obj).count(),
            "resources": Resource.objects.filter(categories=obj, is_deleted=False).count(),
            "plans": Plan.objects.filter(covered_categories=obj).count(),
            # مجوز لغوشده مانع نیست؛ با حذف دسته پاک می‌شود و سابقه‌اش در ActivityLog می‌ماند
            "grants": AccessGrant.objects.filter(category=obj, revoked_at__isnull=True).count(),
            "librarians": librarian_scope_count(obj),
        }
        if any(usage.values()):
            raise InUse(
                "دسته در حال استفاده است؛ ابتدا وابستگی‌های آن را بردارید.", usage=usage
            )
        return ""


class TagPanelViewSet(TaxonomyPanelViewSet):
    serializer_class = TagPanelSerializer
    write_serializer_class = TagWriteSerializer
    model = Tag
    kind = "tag"
    lock_key = TAG_LOCK

    def annotated_queryset(self):
        return Tag.objects.annotate(
            resources_count=Count(
                "resources", filter=Q(resources__is_deleted=False), distinct=True
            )
        )

    def build(self, data):
        return Tag.objects.create(name=data["name"])

    def apply(self, obj, data):
        if "name" in data and data["name"] != obj.name:
            change = f"نام: {obj.name} → {data['name']}"
            obj.name = data["name"]
            obj.save(update_fields=["name"])
            return [change]
        return []

    def check_deletable(self, obj):
        # حذف برچسب مجاز است و پیوند آن از همه‌ی منابع برداشته می‌شود
        return f"پیوند {obj.resources.count()} منبع برداشته شد"
