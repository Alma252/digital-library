from django.urls import path
from rest_framework.routers import SimpleRouter

from .upload_views import upload_resource_file
from .views import ResourceViewSet
from .lookup_views import AuthorLookupViewSet, CategoryLookupViewSet
from .plan_views import PlanViewSet
from .subscription_views import SubscriptionViewSet
from .grant_views import GrantViewSet, grant_detail_not_allowed
from .activity_views import ActivityLogViewSet
from .extraction_views import request_extraction
from .purge_views import ResourcePurgeView
from .cover_views import ResourceCoverView
from .panel_views import PanelResourceList
from .taxonomy_views import CategoryPanelViewSet, TagLookupViewSet, TagPanelViewSet
from .delivery_views import ResourceDownloadView, ResourcePreviewView, ResourceReadView
from .reports_views import report_overview, report_top_resources
from .popular_views import PopularResourceList
from .suggest_views import resource_suggest
from .bulk_import import bulk_resources, bulk_template
from .saved_search_views import (
    SavedSearchCollectionView, SavedSearchDetailView, SavedSearchRunView,
)
from .account_views import (
    AccountActivityView, DashboardView, FavoriteDetailView, FavoriteListView,
    PersonalListCollectionView, PersonalListDetailView, PersonalListResourceView,
    PersonalListResourcesView, ReadStatsView, ReadingDetailView, ReadingListView,
)




router = SimpleRouter()
router.register("resources", ResourceViewSet, basename="resource")
router.register("categories", CategoryLookupViewSet, basename="category")
router.register("authors", AuthorLookupViewSet, basename="author")
router.register("plans", PlanViewSet, basename="plan")
router.register("subscriptions", SubscriptionViewSet, basename="subscription")
router.register("grants", GrantViewSet, basename="grant")
router.register("activity", ActivityLogViewSet, basename="activity")
router.register("tags", TagLookupViewSet, basename="tag")
router.register("panel/categories", CategoryPanelViewSet, basename="panel-category")
router.register("panel/tags", TagPanelViewSet, basename="panel-tag")

urlpatterns = [
    path("resources/bulk/", bulk_resources, name="resource-bulk"),
    path("resources/bulk/template/", bulk_template, name="resource-bulk-template"),
    path("resources/suggest/", resource_suggest, name="resource-suggest"),
    path("resources/popular/", PopularResourceList.as_view(), name="resource-popular"),
] + router.urls + [
    path("resources/<uuid:resource_id>/cover/", ResourceCoverView.as_view(), name="resource-cover"),
    path("panel/resources/", PanelResourceList.as_view(), name="panel-resource-list"),
    path(
        "grants/<int:pk>/",
        grant_detail_not_allowed,
        name="grant-detail-not-allowed",
    ),
    path(
        "resources/<uuid:resource_id>/files/",
        upload_resource_file,
        name="resource-file-upload",
    ),
    path(
        "resources/<uuid:resource_id>/files/<int:file_id>/extract/",
        request_extraction,
        name="resource-file-extract",
    ),
    path("resources/<uuid:resource_id>/read/", ResourceReadView.as_view(), name="resource-read"),
    path("resources/<uuid:resource_id>/download/", ResourceDownloadView.as_view(), name="resource-download"),
    path("resources/<uuid:resource_id>/preview/", ResourcePreviewView.as_view(), name="resource-preview"),
    path(
        "resources/<uuid:resource_id>/permanent/",
        ResourcePurgeView.as_view(),
        name="resource-purge",
    ),
    path("reports/overview/", report_overview, name="report-overview"),
    path("reports/top-resources/", report_top_resources, name="report-top-resources"),
    path("me/favorites/", FavoriteListView.as_view(), name="me-favorites"),
    path("me/favorites/<uuid:resource_id>/", FavoriteDetailView.as_view(), name="me-favorite"),
    path("me/reading/", ReadingListView.as_view(), name="me-reading"),
    path("me/reading/<uuid:resource_id>/", ReadingDetailView.as_view(), name="me-reading-detail"),
    path("me/lists/", PersonalListCollectionView.as_view(), name="me-lists"),
    path("me/lists/<int:list_id>/", PersonalListDetailView.as_view(), name="me-list"),
    path("me/lists/<int:list_id>/resources/", PersonalListResourcesView.as_view(), name="me-list-resources"),
    path(
        "me/lists/<int:list_id>/resources/<uuid:resource_id>/",
        PersonalListResourceView.as_view(),
        name="me-list-resource",
    ),
    path("me/dashboard/", DashboardView.as_view(), name="me-dashboard"),
    path("me/stats/reads/", ReadStatsView.as_view(), name="me-read-stats"),
    path("me/activity/", AccountActivityView.as_view(), name="me-activity"),
    path("me/saved-searches/", SavedSearchCollectionView.as_view(), name="me-saved-searches"),
    path("me/saved-searches/<int:search_id>/", SavedSearchDetailView.as_view(), name="me-saved-search"),
    path("me/saved-searches/<int:search_id>/run/", SavedSearchRunView.as_view(), name="me-saved-search-run"),
]
