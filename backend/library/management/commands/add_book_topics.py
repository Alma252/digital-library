from django.core.management.base import BaseCommand
from django.db import transaction

from library.models import Category
from library.taxonomy_serializers import CategoryWriteSerializer
from library.text_normalize import normalize_fa


TOPICS = {
    "ادبیات": ["رمان", "شعر", "داستان کوتاه", "نقد ادبی"],
    "علوم": ["کامپیوتر", "ریاضی", "فیزیک", "زیست‌شناسی"],
    "تاریخ": ["تاریخ ایران", "تاریخ جهان"],
    "علوم انسانی": ["فلسفه", "جامعه‌شناسی", "حقوق"],
    "هنر": ["موسیقی", "سینما", "نقاشی"],
    "روان‌شناسی و موفقیت": ["رشد فردی", "مهارت‌های ارتباطی"],
    "زبان خارجی": ["آموزش زبان", "واژه‌نامه"],
    "مدیریت و کسب و کار": ["کارآفرینی", "بازاریابی"],
    "زندگی‌نامه و خاطرات": [],
    "کودک و نوجوان": ["داستان کودک", "رمان نوجوان"],
}


class Command(BaseCommand):
    help = "Add missing starter topics without reparenting categories or modifying resources."

    @transaction.atomic
    def handle(self, *args, **options):
        existing = {normalize_fa(c.name): c for c in Category.objects.all()}
        initial = len(existing)

        def ensure(name, parent=None):
            key = normalize_fa(name)
            if key not in existing:
                validator = CategoryWriteSerializer(data={
                    "name": name, "parent_id": parent.pk if parent else None,
                })
                validator.is_valid(raise_exception=True)
                existing[key] = Category.objects.create(**validator.validated_data)
            return existing[key]

        for name, children in TOPICS.items():
            root = ensure(name)
            if root.parent_id is None:
                for child in children:
                    ensure(child, root)
        self.stdout.write(f"{len(existing) - initial} new categories")
