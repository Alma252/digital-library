from django.urls import path

from .views import BookDiscussion

urlpatterns = [path("", BookDiscussion.as_view(), name="book-comments")]
