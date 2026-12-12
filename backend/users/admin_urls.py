from rest_framework.routers import SimpleRouter

from .admin_views import UserAdminViewSet

router = SimpleRouter()
router.register("", UserAdminViewSet, basename="user-admin")

urlpatterns = router.urls
