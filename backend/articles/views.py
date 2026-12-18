import uuid

from django.http import HttpResponse
from django.urls import reverse
from django.db import transaction
from django.db.models import Avg, Count, F, OuterRef, Subquery, Value, IntegerField
from django.db.models.functions import Substr
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from discussions.views import DiscussionView
from library.delivery_views import IgnoreClientContentNegotiation
from library.views import ResourcePagination
from users.permissions import IsAdmin
from .images import encode_image
from .models import Article, ArticleImage, Rating


class ArticleSummary(serializers.ModelSerializer):
    author = serializers.CharField(source="author.username", read_only=True, default="نویسنده حذف‌شده")
    category_name = serializers.CharField(source="category.name", read_only=True, default=None)
    average = serializers.FloatField(read_only=True, default=None)
    votes = serializers.IntegerField(read_only=True, default=0)
    excerpt = serializers.CharField(read_only=True)
    image_url = serializers.SerializerMethodField()
    thumbnail_url = serializers.SerializerMethodField()

    def get_image_url(self, article):
        if not article.image_version:
            return None
        return reverse("article-image", args=[article.pk]) + "?v=" + article.image_version.hex

    def get_thumbnail_url(self, article):
        url = self.get_image_url(article)
        return url + "&size=small" if url else None

    class Meta:
        model = Article
        fields = ["id", "title", "category", "category_name", "author", "created_at",
                  "updated_at", "average", "votes", "excerpt", "image_url", "thumbnail_url"]


class ArticleDetail(ArticleSummary):
    my_score = serializers.IntegerField(read_only=True, default=None)

    image = serializers.FileField(required=False, write_only=True)
    remove_image = serializers.BooleanField(required=False, write_only=True)

    def validate_image(self, value):
        return encode_image(value)

    def validate(self, attrs):
        if attrs.get("remove_image") and "image" in attrs:
            raise serializers.ValidationError({"image": "حذف و تغییر همزمان تصویر ممکن نیست."})
        return attrs

    def save(self, **kwargs):
        image = self.validated_data.pop("image", None)
        remove = self.validated_data.pop("remove_image", False)
        article = super().save(**kwargs)
        if image:
            ArticleImage.objects.update_or_create(
                article=article, defaults={**image, "version": uuid.uuid4()}
            )
        elif remove:
            ArticleImage.objects.filter(article=article).delete()
        return article

    class Meta(ArticleSummary.Meta):
        fields = ArticleSummary.Meta.fields + ["body", "my_score", "image", "remove_image"]


class Vote(serializers.Serializer):
    score = serializers.IntegerField(min_value=1, max_value=5)


class ArticleViewSet(viewsets.ModelViewSet):
    lookup_value_regex = r"[0-9]{1,18}"
    pagination_class = ResourcePagination
    http_method_names = ["get", "post", "patch", "put", "delete", "head", "options"]

    def get_permissions(self):
        if self.action == "rating":
            return [IsAuthenticated()]
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [AllowAny()]
        return [IsAuthenticated(), IsAdmin()]

    def get_serializer_class(self):
        return ArticleSummary if self.action == "list" else ArticleDetail

    def get_queryset(self):
        query = Article.objects.select_related("category", "author").annotate(
            image_version=F("picture__version"),
            average=Avg("ratings__score"), votes=Count("ratings"), excerpt=Substr("body", 1, 180)
        ).order_by("-created_at", "-pk")
        if self.action == "list":
            if category := self.request.query_params.get("category"):
                category_id = serializers.IntegerField(min_value=1, max_value=2**63 - 1).run_validation(category)
                query = query.filter(category_id=category_id)
            return query.defer("body")
        score = Value(None, output_field=IntegerField())
        if self.request.user.is_authenticated:
            score = Subquery(Rating.objects.filter(
                user=self.request.user, article_id=OuterRef("pk")
            ).values("score")[:1])
        return query.annotate(my_score=score)

    @transaction.atomic
    def perform_create(self, serializer):
        article = serializer.save(author=self.request.user)
        serializer.instance = self.get_queryset().get(pk=article.pk)

    @transaction.atomic
    def perform_update(self, serializer):
        serializer.instance = get_object_or_404(Article.objects.select_for_update(), pk=serializer.instance.pk)
        article = serializer.save()
        serializer.instance = self.get_queryset().get(pk=article.pk)

    @action(detail=True, methods=["get"], content_negotiation_class=IgnoreClientContentNegotiation)
    def image(self, request, pk=None):
        field = "thumbnail" if request.query_params.get("size") == "small" else "large"
        picture = get_object_or_404(ArticleImage.objects.only("version", field), article_id=pk)
        if request.query_params.get("v", picture.version.hex) != picture.version.hex:
            raise NotFound()
        response = HttpResponse(bytes(getattr(picture, field)), content_type="image/webp")
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "no-cache"
        return response

    @action(detail=True, methods=["put"])
    @transaction.atomic
    def rating(self, request, pk=None):
        data = Vote(data=request.data)
        data.is_valid(raise_exception=True)
        article = get_object_or_404(Article.objects.select_for_update(), pk=pk)
        Rating.objects.update_or_create(
            article=article, user=request.user, defaults=data.validated_data
        )
        return Response(ArticleDetail(self.get_queryset().get(pk=pk)).data)


class ArticleDiscussion(DiscussionView):
    def target(self, request, pk):
        articles = Article.objects.all()
        if request.method == "POST":
            articles = articles.select_for_update()
        return get_object_or_404(articles, pk=pk)
