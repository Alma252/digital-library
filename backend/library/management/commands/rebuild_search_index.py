from django.core.management.base import BaseCommand

from library.models import Resource
from library.search_index import rebuild_resource_index


class Command(BaseCommand):
    help = "نمایه‌ی جست‌وجوی همه‌ی منابع را از فراداده دوباره می‌سازد."

    def handle(self, *args, **options):
        count = 0
        for resource_id in Resource.objects.values_list("pk", flat=True).iterator():
            rebuild_resource_index(resource_id)
            count += 1
        self.stdout.write(f"نمایه‌ی {count} منبع بازسازی شد.")
