from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = "admin", "مدیر کل"
        LIBRARIAN = "librarian", "کتابدار"
        USER = "user", "کاربر عادی"

    email = models.EmailField(unique=True)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.USER)
    display_name = models.CharField(max_length=50, blank=True, default="", db_default="")
    avatar = models.CharField(max_length=500, blank=True, default="", db_default="")

    # وضعیت حساب با فیلد is_active خود جنگو مدیریت می‌شود
    @property
    def effective_role(self):
        if self.is_superuser:
            return self.Role.ADMIN
        return self.role
    def __str__(self):

        return self.username