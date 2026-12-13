from django.db.models.signals import m2m_changed, post_save
from django.dispatch import receiver

from .models import Author, Resource
from .search_index import SEARCH_FIELDS, rebuild_resource_index


@receiver(post_save, sender=Resource)
def reindex_resource_on_save(sender, instance, created, raw=False, update_fields=None, **kwargs):
    if raw:
        return
    # ذخیره‌ی بخشی که به فیلد قابل‌جست‌وجو دست نمی‌زند (مثل تغییر وضعیت) نمایه را بازسازی نمی‌کند
    if update_fields is not None and not (set(update_fields) & SEARCH_FIELDS):
        return
    rebuild_resource_index(instance.pk)


@receiver(m2m_changed, sender=Resource.authors.through)
def reindex_resource_on_authors_change(sender, instance, action, reverse, pk_set, **kwargs):
    if reverse and action == "pre_clear":
        instance._reindex_resource_ids = list(instance.resources.values_list("pk", flat=True))
        return
    if action not in {"post_add", "post_remove", "post_clear"}:
        return
    if reverse:  # instance یک Author است
        if action == "post_clear":
            ids = getattr(instance, "_reindex_resource_ids", [])
        else:
            ids = pk_set
    else:
        ids = [instance.pk]
    for resource_id in ids or []:
        rebuild_resource_index(resource_id)


@receiver(post_save, sender=Author)
def reindex_resources_on_author_rename(sender, instance, created, raw=False, **kwargs):
    if raw or created:
        return
    for resource_id in list(instance.resources.values_list("pk", flat=True)):
        rebuild_resource_index(resource_id)
