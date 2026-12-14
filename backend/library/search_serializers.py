from rest_framework import serializers

from .serializers import ResourceListSerializer


class ResourceSearchListSerializer(ResourceListSerializer):
    """فهرست با search: فیلد matched_in را هم دارد."""

    matched_in = serializers.SerializerMethodField()

    class Meta(ResourceListSerializer.Meta):
        fields = ResourceListSerializer.Meta.fields + ["matched_in"]

    def get_matched_in(self, resource):
        return [
            label for label in ("metadata", "text")
            if getattr(resource, f"{label}_match", False)
        ]
