from django.contrib.postgres.search import SearchVector
from django.db.models import TextField, Value

from .models import Resource
from .text_normalize import normalize_fa

SEARCH_CONFIG = "simple"
# تغییر این فیلدها نمایه را دوباره می‌سازد (نویسندگان جدا با سیگنال m2m)
SEARCH_FIELDS = {"title", "publisher", "keywords", "description"}


def _vector(text, weight):
    return SearchVector(
        Value(text, output_field=TextField()), weight=weight, config=SEARCH_CONFIG
    )


def rebuild_resource_index(resource_id):
    """نمایه‌ی جست‌وجوی یک منبع را از فراداده می‌سازد.

    از update() استفاده می‌کند: updated_at (که تعارض ویرایش به آن وابسته است) تغییر نمی‌کند،
    سیگنال دوباره اجرا نمی‌شود، و متن اصلی ذخیره‌شده هرگز عوض نمی‌شود.
    وزن‌ها: عنوان A، نویسنده و کلمات کلیدی B، ناشر C، توضیحات D.
    """
    resource = Resource.objects.filter(pk=resource_id).prefetch_related("authors").first()
    if resource is None:
        return
    authors = normalize_fa(" ".join(sorted(author.name for author in resource.authors.all())))
    title = normalize_fa(resource.title)
    keywords = normalize_fa(resource.keywords)
    publisher = normalize_fa(resource.publisher)
    description = normalize_fa(resource.description)

    search_text = " ".join(
        part for part in (title, authors, keywords, publisher, description) if part
    )
    vector = (
        _vector(title, "A")
        + _vector(f"{authors} {keywords}", "B")
        + _vector(publisher, "C")
        + _vector(description, "D")
    )
    Resource.objects.filter(pk=resource_id).update(search_text=search_text, search_vector=vector)
