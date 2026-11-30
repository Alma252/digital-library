from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import ResourceViewSet, upload_resource_file


router = SimpleRouter()
router.register("resources", ResourceViewSet, basename="resource")

urlpatterns = router.urls + [
    path(
        "resources/<uuid:resource_id>/files/",
        upload_resource_file,
        name="resource-file-upload",
    ),
]