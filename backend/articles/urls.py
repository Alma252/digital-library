from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import ArticleDiscussion, ArticleViewSet

router = SimpleRouter()
router.register("", ArticleViewSet, basename="article")
urlpatterns = [
    path("<int:pk>/comments/", ArticleDiscussion.as_view(), name="article-comments"),
] + router.urls
