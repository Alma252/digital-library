from rest_framework import mixins, viewsets
from rest_framework.permissions import AllowAny

from .models import Author, Category
from .serializers import AuthorSerializer, CategoryLookupSerializer

AUTHOR_LOOKUP_LIMIT = 20


class CategoryLookupViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """فهرست همه دسته‌ها به‌صورت آرایه ساده، بدون صفحه‌بندی."""
    serializer_class = CategoryLookupSerializer
    permission_classes = [AllowAny]
    pagination_class = None
    queryset = Category.objects.order_by("name", "id")


class AuthorLookupViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """جست‌وجوی نویسنده برای فرم منبع؛ حداکثر ۲۰ مورد."""
    serializer_class = AuthorSerializer
    permission_classes = [AllowAny]
    pagination_class = None

    def get_queryset(self):
        queryset = Author.objects.order_by("name", "id")
        search = self.request.query_params.get("search", "").strip()
        if search:
            queryset = queryset.filter(name__icontains=search)
        return queryset[:AUTHOR_LOOKUP_LIMIT]