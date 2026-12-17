from django.urls import path
from rest_framework.routers import SimpleRouter

from .admin_views import UserAdminViewSet
from .scope_views import UserScopeView

router = SimpleRouter()
router.register("", UserAdminViewSet, basename="user-admin")

urlpatterns = [
    path("<int:pk>/scope/", UserScopeView.as_view(), name="user-scope"),
] + router.urls
