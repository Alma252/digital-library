import logging

from django.db import transaction

from .models import UsageEvent

logger = logging.getLogger(__name__)


def record_page_view(resource_id, user):
    """رویداد مشاهده‌ی صفحه‌ی منبع (قرارداد ۲.۱ بخش ۶). خطا هرگز مانع پاسخ نمی‌شود."""
    try:
        with transaction.atomic():
            UsageEvent.objects.create(
                resource_id=resource_id,
                user=user if getattr(user, "is_authenticated", False) else None,
                kind=UsageEvent.Kind.PAGE_VIEW,
                success=True,
            )
    except Exception:
        logger.exception("Could not record page view")
