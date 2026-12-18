from django.conf import settings
from django.db import models


class CommentBase(models.Model):
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    # Keep the badge accurate even if an account's role changes later.
    is_admin = models.BooleanField(default=False, editable=False)
    body = models.CharField(max_length=1500)
    parent = models.ForeignKey("self", on_delete=models.CASCADE, null=True, related_name="replies")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True
        ordering = ["-id"]


class BookComment(CommentBase):
    resource = models.ForeignKey("library.Resource", on_delete=models.CASCADE, related_name="comments")
