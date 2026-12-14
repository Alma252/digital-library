import time

from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections, connection

from library.extraction import run_pending_extractions


class Command(BaseCommand):
    help = "فایل‌های در صف استخراج متن (pending) را پردازش می‌کند."

    def add_arguments(self, parser):
        parser.add_argument("--limit", type=int, default=20, help="حداکثر فایل در هر دور")
        parser.add_argument("--loop", action="store_true", help="دائم اجرا شود (توقف با Ctrl+C)")
        parser.add_argument("--interval", type=int, default=5, help="فاصله‌ی دورها بر حسب ثانیه")

    def handle(self, *args, **options):
        if options["limit"] < 1 or options["interval"] < 1:
            raise CommandError("limit و interval باید عدد مثبت باشند.")
        try:
            while True:
                # داخل تراکنش باز نمی‌بندیم؛ بستن اتصال، تراکنش جاری را می‌شکند (مثلاً در تست‌ها)
                if not connection.in_atomic_block:
                    close_old_connections()
                counts = run_pending_extractions(options["limit"])
                if counts:
                    summary = "، ".join(f"{key}: {value}" for key, value in sorted(counts.items()))
                    self.stdout.write(f"پردازش شد ({summary})")
                if not options["loop"]:
                    break
                if not counts:
                    time.sleep(options["interval"])
        except KeyboardInterrupt:
            self.stdout.write("متوقف شد.")
