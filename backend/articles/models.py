import uuid

from django.conf import settings
from django.db import models

from discussions.models import CommentBase


class Article(models.Model):
    title = models.CharField(max_length=180)
    body = models.TextField(max_length=50000)
    category = models.ForeignKey("library.Category", null=True, blank=True, on_delete=models.SET_NULL)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class ArticleComment(CommentBase):
    article = models.ForeignKey(Article, related_name="comments", on_delete=models.CASCADE)


class Rating(models.Model):
    article = models.ForeignKey(Article, related_name="ratings", on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    score = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["article", "user"], name="one_rating_per_reader"),
            models.CheckConstraint(condition=models.Q(score__range=(1, 5)), name="article_score_1_to_5"),
        ]


class ArticleImage(models.Model):
    """Keep the two renditions out of article queries and delete them with their article."""
    article = models.OneToOneField(Article, primary_key=True, related_name="picture", on_delete=models.CASCADE)
    version = models.UUIDField(default=uuid.uuid4, editable=False)
    large = models.BinaryField()
    thumbnail = models.BinaryField()
