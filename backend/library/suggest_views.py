from django.conf import settings
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from . import access
from .suggest import suggest, word_pairs

Q_MIN, Q_MAX = 2, 100
LIMIT_DEFAULT, LIMIT_MAX = 5, 10


class SuggestThrottle(SimpleRateThrottle):
    scope = "resource_suggest"

    def get_rate(self):
        return settings.RESOURCE_SUGGEST_THROTTLE_RATE

    def get_cache_key(self, request, view):
        user = request.user
        ident = user.pk if user and user.is_authenticated else self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


@api_view(["GET"])
@permission_classes([AllowAny])
@throttle_classes([SuggestThrottle])
def resource_suggest(request):
    """پیشنهاد عبارت (بخش ۷ قرارداد ۲.۱). عبارت واردشده هرگز تغییر نمی‌کند."""
    params = request.query_params
    errors = {}

    query = (params.get("q") or "").strip()
    pairs = []
    if not Q_MIN <= len(query) <= Q_MAX:
        errors["q"] = [f"عبارت باید بین {Q_MIN} و {Q_MAX} نویسه باشد."]
    else:
        pairs = word_pairs(query)
        if not pairs:
            errors["q"] = ["عبارت باید حداقل یک کلمه‌ی معتبر داشته باشد."]

    limit = LIMIT_DEFAULT
    raw_limit = (params.get("limit") or "").strip()
    if raw_limit:
        if raw_limit.isascii() and raw_limit.isdigit() and int(raw_limit) >= 1:
            limit = min(int(raw_limit), LIMIT_MAX)
        else:
            errors["limit"] = ["مقدار limit باید عدد صحیح مثبت باشد."]
    if errors:
        raise ValidationError(errors)

    ctx = access.get_access_context(request)
    result = suggest(ctx, pairs, limit)
    return Response({"query": query, **result})
