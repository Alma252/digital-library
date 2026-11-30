from django.urls import path
from .views import upload_resource_file

urlpatterns = [
    path(
        "resources/<uuid:resource_id>/files/",
        upload_resource_file,
        name="resource-file-upload",
    ),
]