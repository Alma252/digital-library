from django.urls import path
from rest_framework.routers import SimpleRouter

from .upload_views import upload_resource_file
from .views import ResourceViewSet


router = SimpleRouter()
router.register("resources", ResourceViewSet, basename="resource")

urlpatterns = router.urls + [
    path(
        "resources/<uuid:resource_id>/files/",
        upload_resource_file,
        name="resource-file-upload",
    ),
]
