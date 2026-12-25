from django.conf import settings
from django.db.models import Count, IntegerField, OuterRef, Q, Subquery, Value
from django.db.models.functions import Coalesce
from rest_framework.generics import ListAPIView
from rest_framework.permissions import AllowAny
from rest_framework.throttling import SimpleRateThrottle

from . import access
from .models import Resource, UsageEvent
from .serializers import ResourceListSerializer
from .views import ResourcePagination


class PopularResourceThrottle(SimpleRateThrottle):
    scope = "resource_popular"

    def get_rate(self):
        return settings.RESOURCE_LIST_THROTTLE_RATE

    def get_cache_key(self, request, view):
        user = request.user
        ident = user.pk if user and user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


def _successful_count(kind):
    """تعداد رویداد موفق یک نوع برای هر منبع. دانلود در این شمارش نیست."""
    return Coalesce(
        Subquery(
            UsageEvent.objects.filter(
                resource_id=OuterRef("pk"),
                kind=kind,
                success=True,
            )
            .order_by()
            .values("resource_id")
            .annotate(total=Count("id"))
            .values("total")[:1],
            output_field=IntegerField(),
        ),
        Value(0),
        output_field=IntegerField(),
    )


class PopularResourceList(ListAPIView):
    """منابع دیدنی با دست‌کم یک مطالعه یا مشاهدهٔ موفق.

    ترتیب: تعداد مطالعهٔ موفق نزولی، سپس تعداد مشاهدهٔ صفحه نزولی، سپس id.
    دو شمارنده با هم جمع نمی‌شوند و در پاسخ هم برنمی‌گردند.
    """

    permission_classes = [AllowAny]
    serializer_class = ResourceListSerializer
    pagination_class = ResourcePagination
    throttle_classes = [PopularResourceThrottle]

    def get_queryset(self):
        ctx = access.get_access_context(self.request)
        visible_ids = (
            Resource.objects.filter(is_deleted=False)
            .filter(access.listing_q(ctx))
            .values("pk")
        )
        return (
            Resource.objects.filter(pk__in=visible_ids)
            .annotate(
                read_count=_successful_count(UsageEvent.Kind.READ),
                page_view_count=_successful_count(UsageEvent.Kind.PAGE_VIEW),
            )
            .filter(Q(read_count__gt=0) | Q(page_view_count__gt=0))
            .prefetch_related("categories", "authors", "tags")
            .order_by("-read_count", "-page_view_count", "id")
        )
