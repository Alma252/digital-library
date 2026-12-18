from django.db import transaction
from django.db.models import Prefetch
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from rest_framework.views import APIView

from library.access import get_access_context
from library.models import Resource
from library.views import ResourcePagination


class CommentInput(serializers.Serializer):
    body = serializers.CharField(max_length=1500)
    parent = serializers.IntegerField(min_value=1, max_value=2**63 - 1, required=False, allow_null=True)


def present(comment):
    return {
        "id": comment.pk, "body": comment.body, "parent": comment.parent_id,
        "is_admin": comment.is_admin, "created_at": comment.created_at,
        "author": comment.author.username if comment.author_id else "کاربر حذف‌شده",
    }


class DiscussionView(APIView):
    permission_classes = [IsAuthenticatedOrReadOnly]

    def target(self, request, **kwargs):
        raise NotImplementedError

    def get(self, request, **kwargs):
        comments = self.target(request, **kwargs).comments
        replies = comments.select_related("author").order_by("id")
        threads = comments.filter(parent=None).select_related("author").prefetch_related(
            Prefetch("replies", queryset=replies, to_attr="answers")
        )
        paginator = ResourcePagination()
        page = paginator.paginate_queryset(threads, request)
        return paginator.get_paginated_response([
            {**present(root), "replies": [present(reply) for reply in root.answers]} for root in page
        ])

    @transaction.atomic
    def post(self, request, **kwargs):
        target = self.target(request, **kwargs)
        data = CommentInput(data=request.data)
        data.is_valid(raise_exception=True)
        admin = request.user.effective_role == "admin"
        parent_id = data.validated_data.get("parent")
        if parent_id is not None:
            if not admin:
                raise PermissionDenied("فقط مدیر می‌تواند پاسخ رسمی ثبت کند.")
            get_object_or_404(target.comments, pk=parent_id, parent=None)
        comment = target.comments.create(
            author=request.user, is_admin=admin, parent_id=parent_id, body=data.validated_data["body"]
        )
        return Response({**present(comment), "replies": []}, status=201)


class BookDiscussion(DiscussionView):
    def target(self, request, resource_id):
        books = Resource.objects.filter(is_deleted=False, status=Resource.Status.PUBLISHED)
        if request.method == "POST":
            books = books.select_for_update()
        book = get_object_or_404(books, pk=resource_id)
        if not get_access_context(request).can_see(book):
            raise NotFound()
        return book
