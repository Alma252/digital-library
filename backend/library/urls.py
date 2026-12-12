from django.urls import path
from rest_framework.routers import SimpleRouter

from .upload_views import upload_resource_file
from .views import ResourceViewSet
from .lookup_views import AuthorLookupViewSet, CategoryLookupViewSet
from .plan_views import PlanViewSet
from .subscription_views import SubscriptionViewSet




router = SimpleRouter()
router.register("resources", ResourceViewSet, basename="resource")
router.register("categories", CategoryLookupViewSet, basename="category")
router.register("authors", AuthorLookupViewSet, basename="author")
router.register("plans", PlanViewSet, basename="plan")
router.register("subscriptions", SubscriptionViewSet, basename="subscription")

urlpatterns = router.urls + [
    path(
        "resources/<uuid:resource_id>/files/",
        upload_resource_file,
        name="resource-file-upload",
    ),
]
