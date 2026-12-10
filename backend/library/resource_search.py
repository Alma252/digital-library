import re
import unicodedata

from django.contrib.postgres.aggregates import StringAgg
from django.contrib.postgres.search import SearchQuery, SearchRank, SearchVector
from django.db.models import Func, OuterRef, Q, TextField, Value
from django.db.models.functions import Coalesce, Concat, Lower
from rest_framework.exceptions import ValidationError
from rest_framework.throttling import SimpleRateThrottle

from . import access
from .models import Resource
from .text_normalize import normalize_fa

# PostgreSQL's translate uses corresponding characters, then drops the unmatched tail.
_SOURCE = "يىكةأإؤ۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩ـ\u200c\u200d" + "".join(
    chr(point) for point in range(0x110000) if unicodedata.category(chr(point)) == "Mn"
)
_TARGET = "ییکهااو" + "0123456789" * 2

ORDERINGS = {
    "-created_at", "created_at", "title", "-title", "publication_year", "-publication_year",
}


def normalized_expression(expression):
    nfkc = Func(expression, template="NORMALIZE(%(expressions)s, NFKC)", output_field=TextField())
    return Lower(Func(nfkc, Value(_SOURCE), Value(_TARGET), function="TRANSLATE", output_field=TextField()))


def search_query(raw):
    if raw is None:
        return None
    value = normalize_fa(raw)
    words = re.findall(r"[^\W_]+", value)
    if not 2 <= len(value) <= 100 or not words:
        raise ValidationError({"search": ["عبارت جست‌وجو باید بین ۲ تا ۱۰۰ نویسه باشد."]})
    return SearchQuery(" & ".join(f"'{word}':*" for word in words), config="simple", search_type="raw")


def metadata_vector(*fields):
    author_names = (
        Resource.authors.through.objects.filter(resource_id=OuterRef("pk"))
        .order_by().values("resource_id")
        .annotate(names=StringAgg("author__name", delimiter=" ")).values("names")
    )
    author_text = Coalesce(author_names, Value("", output_field=TextField()))
    parts = [part for field in (*fields, author_text) for part in (field, Value(" "))]
    return SearchVector(
        normalized_expression(Concat(*parts, output_field=TextField())), config="simple"
    )


def boolean_param(params, key):
    value = params.get(key, "false")
    if value not in ("true", "false"):
        raise ValidationError({key: ["مقدار باید true یا false باشد."]})
    return value == "true"


def filter_resources(queryset, request):
    params = request.query_params
    query = search_query(params.get("search"))
    accessible = boolean_param(params, "accessible")
    calendar = params.get("calendar")
    if calendar is not None and calendar not in Resource.Calendar.values:
        raise ValidationError({"calendar": ["نوع تقویم نامعتبر است."]})

    years = {}
    for key in ("year_from", "year_to"):
        if key in params:
            try:
                value = int(params[key])
                if not 1 <= value <= 2200:
                    raise ValueError
            except ValueError:
                raise ValidationError({key: ["سال انتشار نامعتبر است."]})
            years[key] = value
    if years and not calendar:
        raise ValidationError({"calendar": ["برای بازهٔ سال، نوع تقویم الزامی است."]})
    if years.get("year_from", 0) > years.get("year_to", 2200):
        raise ValidationError({"year_to": ["سال پایان نباید قبل از سال شروع باشد."]})

    ordering = params.get("ordering", "relevance" if query is not None else "-created_at")
    if ordering == "relevance":
        if query is None:
            raise ValidationError({"ordering": ["مرتب‌سازی بر اساس ارتباط به جست‌وجو نیاز دارد."]})
    elif ordering not in ORDERINGS:
        raise ValidationError({"ordering": ["مرتب‌سازی نامعتبر است."]})
    if ordering.lstrip("-") == "publication_year":
        if not calendar:
            raise ValidationError({"calendar": ["برای مرتب‌سازی سال، نوع تقویم الزامی است."]})
        queryset = queryset.filter(publication_year__isnull=False)
    if calendar:
        queryset = queryset.filter(calendar=calendar)
    if "year_from" in years:
        queryset = queryset.filter(publication_year__gte=years["year_from"])
    if "year_to" in years:
        queryset = queryset.filter(publication_year__lte=years["year_to"])

    ctx = access.get_access_context(request)
    can_read = access.operation_q(ctx, access.Op.READ)
    if accessible:
        queryset = queryset.filter(can_read | access.operation_q(ctx, access.Op.DOWNLOAD))
    if query is not None:
        vector = metadata_vector("title", "publisher", "keywords", "description")
        queryset = queryset.alias(metadata_vector=vector).annotate(metadata_match=Q(metadata_vector=query))
        queryset = queryset.filter(metadata_match=True)
        if ordering == "relevance":
            return queryset.order_by(
                SearchRank(vector, query).desc(), "-created_at", "id"
            )
    return queryset.order_by(ordering, "id")


class ResourceSearchThrottle(SimpleRateThrottle):
    scope = "resource_search"

    def get_rate(self):
        return "120/min"

    def get_cache_key(self, request, view):
        ident = request.user.pk if request.user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}
