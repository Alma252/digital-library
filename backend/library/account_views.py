from datetime import datetime, time, timedelta

from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import access
from .models import Favorite, PersonalList, PersonalListItem, ReadingProgress, Resource, UsageEvent
from .serializers import ResourceListSerializer
from .text_normalize import normalize_fa
from .views import ResourcePagination

MAX_LISTS = 50
MAX_LIST_ITEMS = 200


def _visible(request):
    return access.visible_resources(access.get_access_context(request))


def _visible_resource(request, resource_id):
    resource = get_object_or_404(Resource.objects.filter(is_deleted=False), pk=resource_id)
    if not access.get_access_context(request).can_see(resource):
        raise NotFound()
    return resource


def _own_list(request, list_id):
    return get_object_or_404(PersonalList, pk=list_id, user=request.user)


def _list_payload(personal_list, visible_ids):
    count = personal_list.items.filter(resource_id__in=visible_ids).count()
    return {"id": personal_list.id, "name": personal_list.name, "resources_count": count}


def _clean_list_name(raw):
    if not isinstance(raw, str):
        raise ValidationError({"name": ["نام فهرست باید متن باشد."]})
    name = raw.strip()
    if not name or len(name) > 100 or not normalize_fa(name):
        raise ValidationError({"name": ["نام فهرست باید ۱ تا ۱۰۰ نویسه باشد."]})
    return name, normalize_fa(name)


class FavoriteListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        visible = _visible(request)
        favorites = (
            Favorite.objects.filter(user=request.user, resource_id__in=visible.values("id"))
            .order_by("-created_at", "resource_id")
        )
        resources = {
            item.id: item
            for item in visible.filter(id__in=[row.resource_id for row in favorites]).prefetch_related(
                "authors", "categories", "tags",
            )
        }
        ordered = [resources[row.resource_id] for row in favorites if row.resource_id in resources]
        return _page_list(request, ordered)


def _page_list(request, items):
    paginator = ResourcePagination()
    page = paginator.paginate_queryset(items, request)
    data = ResourceListSerializer(page, many=True, context={"request": request}).data
    return paginator.get_paginated_response(data)


class FavoriteDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def put(self, request, resource_id):
        resource = _visible_resource(request, resource_id)
        Favorite.objects.get_or_create(user=request.user, resource=resource)
        return Response({"favorite": True})

    def delete(self, request, resource_id):
        resource = _visible_resource(request, resource_id)
        Favorite.objects.filter(user=request.user, resource=resource).delete()
        return Response(status=204)


class ReadingListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        status = request.query_params.get("status")
        if status not in (ReadingProgress.Status.READING, ReadingProgress.Status.COMPLETED):
            raise ValidationError({"status": ["وضعیت باید reading یا completed باشد."]})
        visible = _visible(request)
        rows = (
            ReadingProgress.objects.filter(
                user=request.user, status=status, resource_id__in=visible.values("id"),
            ).order_by("-updated_at", "resource_id")
        )
        resources = {
            item.id: item
            for item in visible.filter(id__in=[row.resource_id for row in rows]).prefetch_related(
                "authors", "categories", "tags",
            )
        }
        ordered = [resources[row.resource_id] for row in rows if row.resource_id in resources]
        return _page_list(request, ordered)


class ReadingDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def put(self, request, resource_id):
        resource = _visible_resource(request, resource_id)
        status = request.data.get("status") if isinstance(request.data, dict) else None
        if status not in (ReadingProgress.Status.READING, ReadingProgress.Status.COMPLETED):
            raise ValidationError({"status": ["وضعیت باید reading یا completed باشد."]})
        ReadingProgress.objects.update_or_create(
            user=request.user, resource=resource, defaults={"status": status},
        )
        return Response({"status": status})

    def delete(self, request, resource_id):
        resource = _visible_resource(request, resource_id)
        ReadingProgress.objects.filter(user=request.user, resource=resource).delete()
        return Response(status=204)


class PersonalListCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        visible_ids = _visible(request).values("id")
        lists = PersonalList.objects.filter(user=request.user).order_by("name", "id")
        paginator = ResourcePagination()
        page = paginator.paginate_queryset(lists, request)
        return paginator.get_paginated_response([_list_payload(item, visible_ids) for item in page])

    def post(self, request):
        name, key = _clean_list_name(request.data.get("name") if isinstance(request.data, dict) else None)
        if PersonalList.objects.filter(user=request.user).count() >= MAX_LISTS:
            raise ValidationError({"non_field_errors": ["تعداد فهرست‌های شخصی به سقف مجاز رسیده است."]})
        if PersonalList.objects.filter(user=request.user, name_key=key).exists():
            raise ValidationError({"name": ["فهرستی با این نام از قبل دارید."]})
        try:
            with transaction.atomic():
                personal_list = PersonalList.objects.create(user=request.user, name=name, name_key=key)
        except IntegrityError:
            raise ValidationError({"name": ["فهرستی با این نام از قبل دارید."]}) from None
        return Response(_list_payload(personal_list, _visible(request).values("id")), status=201)


class PersonalListDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, list_id):
        return Response(_list_payload(_own_list(request, list_id), _visible(request).values("id")))

    def patch(self, request, list_id):
        personal_list = _own_list(request, list_id)
        name, key = _clean_list_name(request.data.get("name") if isinstance(request.data, dict) else None)
        taken = PersonalList.objects.filter(user=request.user, name_key=key).exclude(pk=personal_list.pk)
        if taken.exists():
            raise ValidationError({"name": ["فهرستی با این نام از قبل دارید."]})
        personal_list.name = name
        personal_list.name_key = key
        try:
            personal_list.save(update_fields=["name", "name_key"])
        except IntegrityError:
            raise ValidationError({"name": ["فهرستی با این نام از قبل دارید."]}) from None
        return Response(_list_payload(personal_list, _visible(request).values("id")))

    def delete(self, request, list_id):
        _own_list(request, list_id).delete()
        return Response(status=204)


class PersonalListResourcesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, list_id):
        personal_list = _own_list(request, list_id)
        visible = _visible(request)
        rows = personal_list.items.filter(resource_id__in=visible.values("id")).order_by("-created_at", "resource_id")
        resources = {
            item.id: item
            for item in visible.filter(id__in=[row.resource_id for row in rows]).prefetch_related(
                "authors", "categories", "tags",
            )
        }
        ordered = [resources[row.resource_id] for row in rows if row.resource_id in resources]
        return _page_list(request, ordered)


class PersonalListResourceView(APIView):
    permission_classes = [IsAuthenticated]

    def put(self, request, list_id, resource_id):
        personal_list = _own_list(request, list_id)
        resource = _visible_resource(request, resource_id)
        if not personal_list.items.filter(resource=resource).exists():
            visible_count = personal_list.items.filter(resource_id__in=_visible(request).values("id")).count()
            if visible_count >= MAX_LIST_ITEMS:
                raise ValidationError({"non_field_errors": ["این فهرست به سقف تعداد منبع رسیده است."]})
            PersonalListItem.objects.get_or_create(personal_list=personal_list, resource=resource)
        return Response({"id": personal_list.id, "resource_id": str(resource.id)})

    def delete(self, request, list_id, resource_id):
        personal_list = _own_list(request, list_id)
        resource = _visible_resource(request, resource_id)
        personal_list.items.filter(resource=resource).delete()
        return Response(status=204)


def _week_start():
    today = timezone.now().date()
    start = today - timedelta(days=6)
    return timezone.make_aware(datetime.combine(start, time.min))


def _successful_reads(request):
    return UsageEvent.objects.filter(
        user=request.user,
        kind=UsageEvent.Kind.READ,
        success=True,
        resource_id__in=_visible(request).values("id"),
    )


class DashboardView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        visible = _visible(request)
        visible_ids = visible.values("id")
        return Response({
            "favorites_count": Favorite.objects.filter(user=request.user, resource_id__in=visible_ids).count(),
            "lists_count": PersonalList.objects.filter(user=request.user).count(),
            "reading_count": ReadingProgress.objects.filter(
                user=request.user, status=ReadingProgress.Status.READING, resource_id__in=visible_ids,
            ).count(),
            "completed_count": ReadingProgress.objects.filter(
                user=request.user, status=ReadingProgress.Status.COMPLETED, resource_id__in=visible_ids,
            ).count(),
            "reads_this_week": _successful_reads(request).filter(created_at__gte=_week_start()).count(),
        })


class ReadStatsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        today = timezone.now().date()
        days = []
        for offset in range(6, -1, -1):
            day = today - timedelta(days=offset)
            start = timezone.make_aware(datetime.combine(day, time.min))
            end = start + timedelta(days=1)
            days.append({
                "date": day.isoformat(),
                "reads": _successful_reads(request).filter(created_at__gte=start, created_at__lt=end).count(),
            })
        return Response({"days": days})


class AccountActivityView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        visible_ids = _visible(request).values("id")
        events = (
            UsageEvent.objects.filter(user=request.user, success=True, resource_id__in=visible_ids)
            .select_related("resource")
            .order_by("-created_at", "-id")
        )
        paginator = ResourcePagination()
        page = paginator.paginate_queryset(events, request)
        return paginator.get_paginated_response([
            {
                "id": event.id,
                "kind": event.kind,
                "resource": {"id": str(event.resource_id), "title": event.resource.title},
                "created_at": event.created_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
            for event in page
        ])
