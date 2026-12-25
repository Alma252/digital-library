"""
ساخت داده‌ی نمونه برای دمو و تست دستی.

    python manage.py seed_demo                  # ساخت / به‌روزرسانی (چندبار اجرا امنه)
    python manage.py seed_demo --reset          # اول داده‌ی seed قبلی پاک می‌شه، بعد دوباره ساخته می‌شه
    python manage.py seed_demo --password XYZ   # رمز حساب‌های دمو
    python manage.py seed_demo --force          # اجرا وقتی DEBUG=False
"""
import hashlib
import io
import shutil
import zipfile
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from PIL import Image, ImageDraw, ImageFont

from library.cover_storage import cover_path, encode_cover, is_cover_key, remove_cover, store_cover
from library.models import (
    AccessGrant, ActivityLog, Author, Category, FileVersion,
    Plan, Resource, ResourceFile, Subscription,
)

User = get_user_model()

SEED_DIR = "seed"            # زیرپوشه‌ی PRIVATE_FILE_STORAGE_ROOT
SEED_NOTE = "[seed]"         # برچسب لاگ‌های نمونه
DEFAULT_PASSWORD = "Demo@12345"
GROUP_NAME = "seed_premium_readers"

USERS = [
    ("admin_demo", "admin"),
    ("librarian_demo", "librarian"),
    ("user_demo", "user"),
    ("subscriber_demo", "user"),
    ("restricted_demo", "user"),
]

AUTHORS = [
    "صادق هدایت", "ابوالقاسم فردوسی", "حافظ شیرازی",
    "Thomas H. Cormen", "ابوالفضل بیهقی", "کتابخانه (داخلی)",
]

# دسته‌ی والد -> فرزندها
CATEGORIES = {
    "ادبیات": ["رمان", "شعر"],
    "علوم": ["کامپیوتر", "ریاضی"],
    "تاریخ": [],
}

RESOURCES = [
    dict(title="بوف کور", authors=["صادق هدایت"], categories=["رمان"],
         publisher="نشر نمونه", year=1315, calendar="shamsi", language="fa",
         status="published", policy="public", file="pdf"),
    dict(title="شاهنامه", authors=["ابوالقاسم فردوسی"], categories=["شعر"],
         publisher="نشر نمونه", year=1390, calendar="shamsi", language="fa",
         status="published", policy="public", file="epub"),
    dict(title="دیوان حافظ", authors=["حافظ شیرازی"], categories=["شعر"],
         publisher="نشر نمونه", year=1385, calendar="shamsi", language="fa",
         status="published", policy="registered", file="pdf"),
    dict(title="Introduction to Algorithms", authors=["Thomas H. Cormen"],
         categories=["کامپیوتر"], publisher="MIT Press", year=2022,
         calendar="gregorian", language="en",
         status="published", policy="subscription", file="pdf"),
    dict(title="مبانی ریاضی گسسته", authors=[], categories=["ریاضی"],
         publisher="نشر نمونه", year=1400, calendar="shamsi", language="fa",
         status="published", policy="subscription", file="pdf"),
    dict(title="تاریخ بیهقی", authors=["ابوالفضل بیهقی"], categories=["تاریخ"],
         publisher="نشر نمونه", year=1388, calendar="shamsi", language="fa",
         status="published", policy="restricted", file="pdf"),
    dict(title="گزارش داخلی کتابخانه", authors=["کتابخانه (داخلی)"], categories=[],
         publisher="", year=None, calendar="", language="fa",
         status="published", policy="confidential", file="pdf"),
    # پیش‌نویس بدون فایل و بدون سیاست دسترسی: publish باید خطا بده
    dict(title="پیش‌نویس ناقص", authors=[], categories=[],
         publisher="", year=None, calendar="", language="fa",
         status="draft", policy="", file=None),
    # پیش‌نویس کامل: publish باید موفق بشه
    dict(title="پیش‌نویس آماده‌ی انتشار", authors=[], categories=["رمان"],
         publisher="نشر نمونه", year=1403, calendar="shamsi", language="fa",
         status="draft", policy="public", file="pdf"),
    dict(title="منبع بایگانی‌شده", authors=[], categories=["تاریخ"],
         publisher="", year=1350, calendar="shamsi", language="fa",
         status="archived", policy="public", file="pdf"),
    # حذف نرم: نباید در هیچ لیستی دیده بشه
    dict(title="منبع حذف‌شده", authors=[], categories=[],
         publisher="", year=None, calendar="", language="fa",
         status="published", policy="public", file="pdf", deleted=True),

    # منبع اختصاصی؛ فقط restricted_demo مجوز «خواندن» دارد (نه دانلود) ← access_status = partial
    dict(title="نسخه خطی نایاب", authors=[], categories=[],
         publisher="", year=None, calendar="", language="fa",
         status="published", policy="restricted", file="pdf"),
]

PLANS = [
    dict(name="طرح ماهانه", duration_days=30, is_active=True,
         description="دسترسی یک‌ماهه به منابع حوزه‌ی کامپیوتر",
         categories=["کامپیوتر"], resources=[]),
    dict(name="طرح سالانه", duration_days=365, is_active=True,
         description="دسترسی یک‌ساله به ریاضی و یک منبع مشخص",
         categories=["ریاضی"], resources=["Introduction to Algorithms"]),
    dict(name="طرح قدیمی (غیرفعال)", duration_days=90, is_active=False,
         description="طرح غیرفعال برای تست", categories=[], resources=[]),
]

# (کاربر، طرح، وضعیت، شروع نسبت به الان به روز، مدت به روز)
SUBSCRIPTIONS = [
    ("subscriber_demo", "طرح ماهانه", "active", -5, 30),
    ("user_demo", "طرح سالانه", "expired", -400, 365),
    ("restricted_demo", "طرح ماهانه", "cancelled", -10, 30),
]


# ---------- ساخت فایل‌های نمونه (فقط برای تست، محتوای واقعی ندارن) ----------

def _make_pdf(label):
    """یک PDF یک‌صفحه‌ای معتبر. label باید ASCII باشه و پرانتز نداشته باشه."""
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        None,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    stream = ("BT /F1 20 Tf 72 760 Td (%s) Tj ET" % label).encode()
    objs[3] = b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objs) + 1, xref)
    return bytes(out)


COVER_PALETTES = [
    ((61, 45, 120), (244, 231, 197)),
    ((31, 79, 120), (231, 243, 255)),
    ((31, 90, 69), (231, 247, 239)),
    ((122, 61, 44), (255, 232, 220)),
    ((106, 47, 92), (253, 231, 244)),
    ((106, 84, 36), (255, 244, 214)),
]


def _cover_font(size, bold=False, latin=False):
    if latin:
        names = (
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold
            else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        )
    else:
        names = (
            "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf" if bold
            else "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold
            else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        )
    for name in names:
        if Path(name).is_file():
            return ImageFont.truetype(name, size)
    return ImageFont.load_default()


def _wrap_cover_text(draw, text, font, max_width, direction, language):
    words = str(text).split()
    lines = []
    current = ""
    for word in words:
        trial = word if not current else f"{current} {word}"
        box = draw.textbbox((0, 0), trial, font=font, direction=direction, language=language)
        if box[2] - box[0] <= max_width or not current:
            current = trial
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines[:4]


def make_demo_cover(title, author="", language="fa"):
    """جلد نمونه با عنوان و نویسنده. فقط برای داده‌ی دمو است."""
    width, height = 600, 900
    palette = COVER_PALETTES[sum(ord(char) for char in title) % len(COVER_PALETTES)]
    background, ink = palette
    image = Image.new("RGB", (width, height), background)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 28, height), fill=tuple(max(0, channel - 28) for channel in background))
    draw.rectangle((56, 48, width - 40, height - 48), outline=ink, width=3)
    latin = language == "en" or not any("\u0600" <= char <= "\u06ff" for char in title)
    direction = "ltr" if latin else "rtl"
    title_font = _cover_font(42 if latin else 46, bold=True, latin=latin)
    author_font = _cover_font(26 if latin else 28, latin=latin)
    y = 340
    for line in _wrap_cover_text(draw, title, title_font, 460, direction, language or "fa"):
        draw.text((width / 2 + 8, y), line, font=title_font, fill=ink, anchor="mm", direction=direction, language=language or "fa")
        y += 62
    if author:
        draw.text(
            (width / 2 + 8, y + 24), author, font=author_font, fill=ink,
            anchor="mm", direction=direction, language=language or "fa",
        )
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    buffer.seek(0)
    return encode_cover(buffer)


def cover_is_placeholder(key):
    if not is_cover_key(key):
        return True
    try:
        path = cover_path(key)
        if not path.is_file():
            return True
        with Image.open(path) as image:
            colors = image.convert("RGB").getcolors(maxcolors=32)
            return colors is not None and len(colors) <= 16
    except (OSError, ValueError):
        return True


def _make_epub(label):
    """یک EPUB حداقلی. تاریخ ثابت می‌ذاریم تا sha256 بین اجراها عوض نشه."""
    buf = io.BytesIO()

    def add(z, name, data, stored=False):
        zi = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
        zi.compress_type = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
        z.writestr(zi, data)

    with zipfile.ZipFile(buf, "w") as z:
        add(z, "mimetype", "application/epub+zip", stored=True)
        add(z, "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" '
            'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
            '<rootfile full-path="content.opf" '
            'media-type="application/oebps-package+xml"/></rootfiles></container>')
        add(z, "content.opf",
            '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" '
            'version="2.0" unique-identifier="id"><metadata '
            'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>%s</dc:title>'
            '<dc:language>fa</dc:language><dc:identifier id="id">seed-%s</dc:identifier>'
            '</metadata><manifest><item id="c1" href="c1.xhtml" '
            'media-type="application/xhtml+xml"/></manifest><spine>'
            '<itemref idref="c1"/></spine></package>' % (label, label))
        add(z, "c1.xhtml",
            '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml">'
            '<head><title>%s</title></head><body><p>%s</p></body></html>' % (label, label))
    return buf.getvalue()


class Command(BaseCommand):
    help = "ساخت داده‌ی نمونه (کاربر، منبع، طرح، اشتراک، مجوز، لاگ) برای دمو و تست"

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true",
                            help="اول داده‌ی seed قبلی را پاک می‌کند")
        parser.add_argument("--password", default=DEFAULT_PASSWORD,
                            help="رمز همه‌ی حساب‌های دمو")
        parser.add_argument("--force", action="store_true",
                            help="اجازه‌ی اجرا وقتی DEBUG=False")

    def handle(self, *args, **opts):
        if not settings.DEBUG and not opts["force"]:
            raise CommandError(
                "DEBUG=False است و seed حساب‌هایی با رمز شناخته‌شده می‌سازد. "
                "اگر مطمئنی، با --force اجرا کن."
            )

        with transaction.atomic():
            if opts["reset"]:
                self._reset()
            users = self._seed_users(opts["password"])
            authors = {n: Author.objects.get_or_create(name=n)[0] for n in AUTHORS}
            cats = self._seed_categories()
            resources = self._seed_resources(users["librarian_demo"], authors, cats)
            plans = self._seed_plans(cats, resources)
            self._seed_subscriptions(users, plans, users["admin_demo"])
            self._seed_grants(users, resources, cats)
            self._seed_logs(users, resources)

        self.stdout.write(self.style.SUCCESS("seed انجام شد."))
        self.stdout.write(f"رمز همه‌ی حساب‌ها: {opts['password']}")
        for username, role in USERS:
            self.stdout.write(f"  {username:<18} ({role})")

    # ---------- پاک‌سازی ----------

    def _reset(self):
        plan_names = [p["name"] for p in PLANS]
        User.objects.filter(username__in=[u for u, _ in USERS]).delete()
        for resource in Resource.objects.filter(title__in=[r["title"] for r in RESOURCES]):
            remove_cover(resource.cover_image)
        Resource.objects.filter(title__in=[r["title"] for r in RESOURCES]).delete()
        Subscription.objects.filter(plan__name__in=plan_names).delete()
        Plan.objects.filter(name__in=plan_names).delete()
        Group.objects.filter(name=GROUP_NAME).delete()
        all_cats = list(CATEGORIES) + [c for ch in CATEGORIES.values() for c in ch]
        Category.objects.filter(name__in=all_cats).delete()
        Author.objects.filter(name__in=AUTHORS).delete()
        ActivityLog.objects.filter(note__startswith=SEED_NOTE).delete()
        shutil.rmtree(Path(settings.PRIVATE_FILE_STORAGE_ROOT) / SEED_DIR,
                      ignore_errors=True)

    # ---------- ساخت داده ----------

    def _seed_users(self, password):
        users = {}
        for username, role in USERS:
            user, _ = User.objects.get_or_create(
                username=username,
                defaults={"email": f"{username}@example.com", "role": role},
            )
            user.role = role
            user.is_superuser = role == "admin"
            user.is_staff = role == "admin"
            user.is_active = True
            user.set_password(password)
            user.save()
            users[username] = user
        return users

    def _seed_categories(self):
        cats = {}
        for parent_name, children in CATEGORIES.items():
            parent, _ = Category.objects.get_or_create(name=parent_name)
            cats[parent_name] = parent
            for child_name in children:
                child, _ = Category.objects.get_or_create(name=child_name)
                if child.parent_id != parent.pk:
                    child.parent = parent
                    child.save(update_fields=["parent"])
                cats[child_name] = child
        return cats

    def _seed_resources(self, librarian, authors, cats):
        result = {}
        for index, spec in enumerate(RESOURCES, start=1):
            resource = Resource.objects.filter(title=spec["title"]).first()
            if resource is None:
                resource = Resource(title=spec["title"], created_by=librarian)
            resource.publisher = spec["publisher"]
            resource.publication_year = spec["year"]
            resource.calendar = spec["calendar"]
            resource.language = spec["language"]
            resource.description = "منبع نمونه برای آزمایش سیستم"
            resource.keywords = "نمونه، دمو"
            resource.status = spec["status"]
            resource.access_policy = spec["policy"]
            if spec.get("deleted"):
                resource.is_deleted = True
                resource.deleted_at = resource.deleted_at or timezone.now()
            else:
                resource.is_deleted = False
                resource.deleted_at = None
            resource.save()
            resource.authors.set([authors[n] for n in spec["authors"]])
            resource.categories.set([cats[n] for n in spec["categories"]])
            if spec["file"]:
                self._ensure_file(resource, spec["file"], librarian, index)
            if not spec.get("deleted"):
                self._ensure_cover(resource)
            result[spec["title"]] = resource
        return result


    def _ensure_cover(self, resource):
        if not cover_is_placeholder(resource.cover_image):
            return
        previous = resource.cover_image
        author = resource.authors.order_by("name").first()
        content = make_demo_cover(
            resource.title,
            author.name if author else "",
            resource.language or "fa",
        )
        key = store_cover(content)
        resource.cover_image = key
        resource.save(update_fields=["cover_image"])
        if previous and previous != key:
            remove_cover(previous)

    def _ensure_file(self, resource, file_type, librarian, index):
        resource_file, _ = ResourceFile.objects.get_or_create(
            resource=resource, file_type=file_type
        )
        current = resource_file.versions.filter(is_current=True).first()
        if current is not None and not current.stored_path.startswith(f"{SEED_DIR}/"):
            return  # فایل واقعیِ آپلودشده؛ دست نمی‌زنیم

        label = f"Demo resource {index}"
        data = _make_pdf(label) if file_type == "pdf" else _make_epub(label)
        rel = f"{SEED_DIR}/{resource.pk}.{file_type}"
        path = Path(settings.PRIVATE_FILE_STORAGE_ROOT) / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

        FileVersion.objects.update_or_create(
            file=resource_file, is_current=True,
            defaults=dict(
                stored_path=rel,
                original_name=f"demo-{index}.{file_type}",
                size=len(data),
                sha256=hashlib.sha256(data).hexdigest(),
                uploaded_by=librarian,
            ),
        )

    def _seed_plans(self, cats, resources):
        plans = {}
        for spec in PLANS:
            plan, _ = Plan.objects.update_or_create(
                name=spec["name"],
                defaults=dict(duration_days=spec["duration_days"],
                              description=spec["description"],
                              is_active=spec["is_active"]),
            )
            plan.covered_categories.set([cats[n] for n in spec["categories"]])
            plan.covered_resources.set([resources[t] for t in spec["resources"]])
            plans[spec["name"]] = plan
        return plans

    def _seed_subscriptions(self, users, plans, admin):
        now = timezone.now()
        for username, plan_name, status, start_offset, days in SUBSCRIPTIONS:
            start = now + timedelta(days=start_offset)
            Subscription.objects.update_or_create(
                user=users[username], plan=plans[plan_name], status=status,
                defaults=dict(
                    created_by=admin,
                    start_date=start,
                    end_date=start + timedelta(days=days),
                ),
            )

    def _seed_grants(self, users, resources, cats):
        now = timezone.now()
        admin = users["admin_demo"]
        window = dict(valid_from=now - timedelta(days=1),
                      valid_until=now + timedelta(days=30))
        restricted = resources["تاریخ بیهقی"]

        # مجوز فعال برای کاربر اختصاصی
        for op in ("read", "download"):
            AccessGrant.objects.get_or_create(
                user=users["restricted_demo"], resource=restricted, operation=op,
                defaults=dict(granted_by=admin, **window),
            )
        # مجوز لغوشده
        AccessGrant.objects.get_or_create(
            user=users["user_demo"], resource=restricted, operation="download",
            defaults=dict(granted_by=admin, revoked_at=now, **window),
        )
        # مجوز گروهی روی یک دسته
        group, _ = Group.objects.get_or_create(name=GROUP_NAME)
        group.user_set.add(users["subscriber_demo"])
        AccessGrant.objects.get_or_create(
            group=group, category=cats["تاریخ"], operation="preview",
            defaults=dict(granted_by=admin, **window),
        )

        # فقط «خواندن» روی یک منبع اختصاصی دیگر ← partial
        rare = resources["نسخه خطی نایاب"]
        AccessGrant.objects.get_or_create(
            user=users["restricted_demo"], resource=rare, operation="read",
            defaults=dict(granted_by=admin, **window),
        )

    def _seed_logs(self, users, resources):
        if ActivityLog.objects.filter(note__startswith=SEED_NOTE).exists():
            return
        lib = users["librarian_demo"]
        rows = [
            (lib, "resource.publish", resources["بوف کور"].pk, "success", ""),
            (lib, "resource.publish", resources["پیش‌نویس ناقص"].pk, "failure",
             "فیلدهای ناقص: file، access_policy"),
            (lib, "resource.update_policy", resources["تاریخ بیهقی"].pk, "success",
             "registered → restricted"),
            (users["admin_demo"], "resource.delete", resources["منبع حذف‌شده"].pk,
             "success", ""),
        ]
        for actor, action, target_id, result, note in rows:
            ActivityLog.objects.create(
                actor=actor, action=action, target_type="resource",
                target_id=str(target_id), result=result,
                note=f"{SEED_NOTE} {note}".strip(),
            )