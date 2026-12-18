from django.contrib.postgres.aggregates import StringAgg
from django.contrib.postgres.search import SearchVector
from django.db.models import Exists, OuterRef, Prefetch, Subquery
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated

from users.permissions import IsAdmin, IsLibrarianOrAdmin

from . import access
from .models import Author, FileVersion, Resource, ResourceFile, Tag
from .search import SEARCH_CONFIG, build_search_query
from .serializers import AuthorSerializer, TagSerializer
from .sql_normalize import normalized_expression
from .views import ResourcePagination

NO_FILE = "no_file"


class PanelResourceFilters(serializers.Serializer):
    deleted = serializers.ChoiceField(choices=("true", "false"), required=False)
    search = serializers.CharField(required=False, allow_blank=True)
    status = serializers.ChoiceField(choices=Resource.Status.values, required=False, allow_blank=True)
    access_policy = serializers.ChoiceField(
        choices=Resource.AccessPolicy.values, required=False, allow_blank=True,
    )
    file_type = serializers.ChoiceField(
        choices=ResourceFile._meta.get_field("file_type").choices, required=False, allow_blank=True,
    )
    extraction = serializers.ChoiceField(
        choices=[*FileVersion.ExtractionStatus.values, NO_FILE], required=False, allow_blank=True,
    )
    language = serializers.CharField(required=False, allow_blank=True)


class PanelFileSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="file_id")
    file_type = serializers.CharField(source="file.file_type")

    class Meta:
        model = FileVersion
        fields = (
            "id", "original_name", "file_type", "size",
            "extraction_status", "extraction_error", "extracted_at",
        )


class PanelResourceSerializer(serializers.ModelSerializer):
    authors = AuthorSerializer(many=True, read_only=True)
    tags = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    file_type = serializers.SerializerMethodField()
    files = serializers.SerializerMethodField()

    class Meta:
        model = Resource
        fields = (
            "id", "title", "authors", "tags", "status", "access_policy", "file_type",
            "created_by", "created_at", "updated_at", "files",
        )

    def get_tags(self, resource):
        ordered = sorted(resource.tags.all(), key=lambda tag: (tag.name, tag.id))
        return TagSerializer(ordered, many=True).data

    def get_created_by(self, resource):
        if resource.created_by is None:
            return None
        return {"id": resource.created_by_id, "username": resource.created_by.username}

    def get_file_type(self, resource):
        versions = (version for file in resource.files.all() for version in file.current_versions)
        newest = max(versions, key=lambda version: (version.uploaded_at, version.pk), default=None)
        return newest.file.file_type if newest else None

    def get_files(self, resource):
        versions = [version for file in resource.files.all() for version in file.current_versions]
        return PanelFileSerializer(versions, many=True, context=self.context).data


class DeletedPanelResourceSerializer(PanelResourceSerializer):
    class Meta(PanelResourceSerializer.Meta):
        fields = PanelResourceSerializer.Meta.fields + ("deleted_at",)


class PanelResourceList(ListAPIView):
    permission_classes = [IsAuthenticated, IsLibrarianOrAdmin]
    pagination_class = ResourcePagination
    serializer_class = PanelResourceSerializer
    http_method_names = ["get", "head", "options"]

    def get_serializer_class(self):
        if self.request.query_params.get("deleted") == "true":
            return DeletedPanelResourceSerializer
        return super().get_serializer_class()

    def get_queryset(self):
        filters = PanelResourceFilters(data=self.request.query_params)
        filters.is_valid(raise_exception=True)
        params = filters.validated_data
        deleted = params.get("deleted") == "true"
        if deleted and not IsAdmin().has_permission(self.request, self):
            raise PermissionDenied()
        queryset = Resource.objects.filter(
            is_deleted=deleted,
            **{name: params[name] for name in ("status", "access_policy", "language") if params.get(name)},
        )
        queryset = queryset.filter(access.manageable_filter_q(self.request.user)).distinct()

        category_values = self.request.query_params.getlist("category")
        if category_values:
            try:
                category_ids = [int(value) for value in category_values]
            except ValueError:
                raise ValidationError(
                    {"category": ["شناسهٔ هر دسته باید عدد صحیح باشد."]}
                )
            queryset = queryset.filter(categories__id__in=category_ids).distinct()
        tag_values = self.request.query_params.getlist("tag")
        if tag_values:
            try:
                tag_ids = [int(value) for value in tag_values]
            except ValueError:
                raise ValidationError({"tag": ["شناسهٔ هر برچسب باید عدد صحیح باشد."]})
            queryset = queryset.filter(tags__id__in=tag_ids).distinct()

        current_versions = FileVersion.objects.filter(is_current=True)
        file_type = params.get("file_type")
        extraction = params.get("extraction")
        versions = current_versions.filter(file__resource_id=OuterRef("pk"))
        if extraction == NO_FILE:
            queryset = queryset.none() if file_type else queryset.filter(~Exists(versions))
        elif file_type or extraction:
            if file_type:
                versions = versions.filter(file__file_type=file_type)
            if extraction:
                versions = versions.filter(extraction_status=extraction)
            queryset = queryset.filter(Exists(versions))

        if search := params.get("search"):
            errors = {}
            query = build_search_query(search, errors)
            if errors:
                raise ValidationError(errors)
            authors = (
                Resource.authors.through.objects.filter(resource_id=OuterRef("pk")).order_by()
                .values("resource_id").annotate(names=StringAgg(normalized_expression("author__name"), delimiter=" "))
                .values("names")
            )
            vector = SearchVector(normalized_expression("title"), Subquery(authors), config=SEARCH_CONFIG)
            queryset = queryset.alias(panel_search=vector).filter(panel_search=query)

        return queryset.select_related("created_by").prefetch_related(
            Prefetch("authors", queryset=Author.objects.order_by("id")),
            Prefetch("tags", queryset=Tag.objects.order_by("name", "id")),
            Prefetch("files", queryset=ResourceFile.objects.order_by("id").prefetch_related(
                Prefetch("versions", queryset=current_versions.order_by("pk"), to_attr="current_versions"),
            )),
        ).order_by("-updated_at", "id")
