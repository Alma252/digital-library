from rest_framework.routers import SimpleRouter

from .views import ResourceViewSet
from .lookup_views import AuthorLookupViewSet, CategoryLookupViewSet
from .views import ResourceViewSet


router = SimpleRouter()
router.register("resources", ResourceViewSet, basename="resource")
router.register("categories", CategoryLookupViewSet, basename="category")
router.register("authors", AuthorLookupViewSet, basename="author")

urlpatterns = router.urls