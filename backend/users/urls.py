from django.urls import path
from rest_framework_simplejwt.views import TokenRefreshView

from .avatar_views import AvatarView
from .views import ChangePasswordView, LoginView, LogoutView, MeView, RegisterView

urlpatterns = [
    path("register/", RegisterView.as_view()),
    path("login/", LoginView.as_view()),
    path("refresh/", TokenRefreshView.as_view()),
    path("logout/", LogoutView.as_view()),
    path("change-password/", ChangePasswordView.as_view()),
    path("me/avatar/", AvatarView.as_view()),
    path("me/", MeView.as_view()),
]