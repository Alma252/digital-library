from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from . import access
from .models import Resource, SavedSearch
from .saved_search import MAX_SAVED_SEARCHES, clean_name, normalize_query, query_dict, validate_against_list
from .search import ResourceListFilterBackend
from .search_serializers import ResourceSearchListSerializer
from .serializers import ResourceListSerializer
from .views import ResourcePagination


def _own(request, search_id):
    return get_object_or_404(SavedSearch, pk=search_id, user=request.user)


def _payload(item):
    return {"id": item.id, "name": item.name, "query": item.query}


def _save(request, item, *, creating):
    data = request.data if isinstance(request.data, dict) else {}
    if creating or "name" in data:
        name, key = clean_name(data.get("name"))
        taken = SavedSearch.objects.filter(user=request.user, name_key=key)
        if item is not None:
            taken = taken.exclude(pk=item.pk)
        if taken.exists():
            raise ValidationError({"name": ["جست‌وجویی با این نام از قبل دارید."]})
    else:
        name, key = item.name, item.name_key
    if creating or "query" in data:
        query = normalize_query(data.get("query"))
        validate_against_list(request, query)
    else:
        query = item.query
    if creating and SavedSearch.objects.filter(user=request.user).count() >= MAX_SAVED_SEARCHES:
        raise ValidationError({"non_field_errors": ["تعداد جست‌وجوهای ذخیره‌شده به سقف مجاز رسیده است."]})
    try:
        with transaction.atomic():
            if creating:
                item = SavedSearch.objects.create(user=request.user, name=name, name_key=key, query=query)
            else:
                item.name = name
                item.name_key = key
                item.query = query
                item.save(update_fields=["name", "name_key", "query"])
    except IntegrityError:
        raise ValidationError({"name": ["جست‌وجویی با این نام از قبل دارید."]}) from None
    return item


class SavedSearchCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        items = SavedSearch.objects.filter(user=request.user).order_by("-created_at", "-id")
        paginator = ResourcePagination()
        page = paginator.paginate_queryset(items, request)
        return paginator.get_paginated_response([_payload(item) for item in page])

    def post(self, request):
        return Response(_payload(_save(request, None, creating=True)), status=201)


class SavedSearchDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, search_id):
        return Response(_payload(_own(request, search_id)))

    def patch(self, request, search_id):
        return Response(_payload(_save(request, _own(request, search_id), creating=False)))

    def delete(self, request, search_id):
        _own(request, search_id).delete()
        return Response(status=204)


class SavedSearchRunView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, search_id):
        saved = _own(request, search_id)
        params = query_dict(saved.query)
        for key in ("page", "page_size"):
            if key in request.query_params:
                params[key] = request.query_params[key]
        original = request._request.GET
        request._request.GET = params
        try:
            ctx = access.get_access_context(request)
            queryset = Resource.objects.filter(is_deleted=False).filter(access.listing_q(ctx)).distinct()
            queryset = queryset.prefetch_related("categories", "authors", "tags")
            if saved.query.get("category"):
                queryset = queryset.filter(categories__id__in=saved.query["category"]).distinct()
            if saved.query.get("tag"):
                queryset = queryset.filter(tags__id__in=saved.query["tag"]).distinct()
            if saved.query.get("language"):
                queryset = queryset.filter(language=saved.query["language"])
            if saved.query.get("file_type"):
                queryset = queryset.filter(
                    files__versions__is_current=True,
                    files__versions__file__file_type=saved.query["file_type"],
                ).distinct()
            queryset = ResourceListFilterBackend().filter_queryset(
                request, queryset, type("View", (), {"action": "list"})(),
            )
            paginator = ResourcePagination()
            page = paginator.paginate_queryset(queryset, request)
            serializer = ResourceSearchListSerializer if saved.query.get("search") else ResourceListSerializer
            data = serializer(page, many=True, context={"request": request}).data
            return paginator.get_paginated_response(data)
        finally:
            request._request.GET = original
