from datetime import timedelta

from django.contrib.auth.models import AnonymousUser
from django.contrib.postgres.search import SearchVector
from django.core.cache import cache
from django.core.management import call_command
from django.db.models import Value
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from users.models import User

from . import access
from .models import AccessGrant, Author, Category, FileText, FileVersion, Plan, Resource, ResourceFile, Subscription
from .search_index import SEARCH_CONFIG, rebuild_resource_index
from .text_normalize import normalize_fa

P = Resource.AccessPolicy
URL = "/api/resources/"


def make(title, *, authors=(), status=Resource.Status.PUBLISHED, policy=P.PUBLIC, **fields):
    resource = Resource.objects.create(
        title=title, status=status, access_policy=policy, **fields)
    for name in authors:
        author, _ = Author.objects.get_or_create(name=name)
        resource.authors.add(author)
    return resource


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", "Str0ng-Pass-123", role=role)


class SearchTestBase(APITestCase):
    def get(self, query=None, client=None):
        return (client or self.client).get(URL, {"page_size": 50, **(query or {})})

    def search(self, query=None, client=None):
        response = self.get(query, client)
        self.assertEqual(response.status_code, 200, response.data)
        return response

    def titles(self, query=None, client=None):
        return [item["title"] for item in self.search(query, client).data["results"]]


class SearchBehaviorTests(SearchTestBase):
    def test_every_word_must_match_and_each_word_is_a_prefix(self):
        make("تاریخ معاصر ایران")
        self.assertEqual(self.titles({"search": "تار"}), ["تاریخ معاصر ایران"])
        self.assertEqual(self.titles({"search": "معا ایر"}), ["تاریخ معاصر ایران"])
        self.assertEqual(self.titles({"search": "معاصر ژاپن"}), [])
        self.assertEqual(self.titles({"search": "ریخ"}), [])      # وسط کلمه تطبیق نمی‌خورد

    def test_persian_normalization_in_query_and_index(self):
        make("كتاب علي")
        make("می‌خواهم یاد بگیرم")
        make("سال 1390 ایران")
        self.assertEqual(self.titles({"search": "کتاب علی"}), ["كتاب علي"])
        self.assertEqual(self.titles({"search": "علي"}), ["كتاب علي"])
        self.assertEqual(self.titles({"search": "میخواهم"}), ["می‌خواهم یاد بگیرم"])
        self.assertEqual(self.titles({"search": "می‌خواهم"}), ["می‌خواهم یاد بگیرم"])
        self.assertEqual(self.titles({"search": "۱۳۹۰"}), ["سال 1390 ایران"])

    def test_stored_text_is_never_changed(self):
        make("كتاب علي")
        self.assertEqual(Resource.objects.get().title, "كتاب علي")

    def test_title_author_publisher_keywords_and_description_are_searched(self):
        make("عنوانیکتا")
        make("کتاب اول", authors=["نویسندهیکتا"])
        make("کتاب دوم", publisher="ناشریکتا")
        make("کتاب سوم", keywords="کلیدیکتا")
        make("کتاب چهارم", description="توضیحیکتا")
        for word, expected in [
            ("عنوانیکتا", "عنوانیکتا"), ("نویسندهیکتا", "کتاب اول"), ("ناشریکتا", "کتاب دوم"),
            ("کلیدیکتا", "کتاب سوم"), ("توضیحیکتا", "کتاب چهارم"),
        ]:
            with self.subTest(word=word):
                self.assertEqual(self.titles({"search": word}), [expected])

    def test_relevance_is_the_default_order_with_search(self):
        make("درخت دانش")                                       # عنوان: وزن بالا، قدیمی‌تر
        make("کتابی دیگر", description="درباره درخت")           # توضیحات: وزن پایین، جدیدتر
        self.assertEqual(self.titles({"search": "درخت"}), ["درخت دانش", "کتابی دیگر"])
        self.assertEqual(
            self.titles({"search": "درخت", "ordering": "-created_at"}),
            ["کتابی دیگر", "درخت دانش"])

    def test_search_length_and_empty_terms_are_rejected(self):
        for value in ("ا", "x" * 101, "!!!"):
            with self.subTest(value=value):
                response = self.get({"search": value})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["code"], "validation_error")
                self.assertIn("search", response.data["errors"])
        make("یک کتاب")
        self.assertEqual(self.search({"search": "   "}).data["count"], 1)   # خالی = بدون جست‌وجو

    def test_hidden_resources_never_appear_in_results_or_count(self):
        word = "ناپیدا"
        make(f"{word} عمومی")
        make(f"{word} پیش‌نویس", status=Resource.Status.DRAFT)
        make(f"{word} محرمانه", policy=P.CONFIDENTIAL)
        make(f"{word} حذف‌شده", is_deleted=True)
        guest = self.search({"search": word})
        self.assertEqual(guest.data["count"], 1)
        self.assertEqual([i["title"] for i in guest.data["results"]], [f"{word} عمومی"])
        librarian = APIClient()
        librarian.force_authenticate(make_user("s_lib", "librarian"))
        staff = self.search({"search": word}, librarian)
        self.assertEqual(staff.data["count"], 3)                  # حذف‌شده برای کارکنان هم نیست
        self.assertNotIn(f"{word} حذف‌شده", [i["title"] for i in staff.data["results"]])

    def test_matched_in_is_present_only_with_search(self):
        make("کتاب نمونه")
        with_search = self.search({"search": "نمونه"}).data["results"][0]
        self.assertEqual(with_search["matched_in"], ["metadata"])
        self.assertNotIn("matched_in", self.search().data["results"][0])

    def test_search_combines_with_other_filters_and_pagination(self):
        for i in range(3):
            make(f"کتاب نمونه {i}", language="fa")
        make("کتاب نمونه انگلیسی", language="en")
        self.assertEqual(self.search({"search": "نمونه", "language": "en"}).data["count"], 1)
        page = self.search({"search": "نمونه", "language": "fa", "page_size": 2})
        self.assertEqual(page.data["count"], 3)
        self.assertEqual(page.data["total_pages"], 2)
        self.assertIn("search=", page.data["next"])

    def test_in_text_is_validated_and_metadata_remains_searchable(self):
        make("کتاب نمونه")
        self.assertEqual(self.titles({"search": "نمونه", "in_text": "true"}), ["کتاب نمونه"])
        response = self.get({"search": "نمونه", "in_text": "maybe"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("in_text", response.data["errors"])


class TextSearchTests(SearchTestBase):
    def add_text(self, resource, text, *, current=True, state=FileVersion.ExtractionStatus.DONE,
                 file_type="pdf"):
        resource_file, _ = ResourceFile.objects.get_or_create(resource=resource, file_type=file_type)
        version = FileVersion.objects.create(
            file=resource_file, original_name=f"sample.{file_type}",
            stored_path=f"fixtures/{resource.pk}.{file_type}", sha256="a" * 64, size=1,
            is_current=current, extraction_status=state,
        )
        normalized = normalize_fa(text)
        FileText.objects.create(
            version=version, text=text, normalized_text=normalized, char_count=len(text),
            search_vector=SearchVector(Value(normalized), config=SEARCH_CONFIG),
        )

    def test_text_metadata_and_both_are_reported_without_mixing_words(self):
        self.add_text(make("متن مستقل"), "كتابخانه دانشگاه")
        self.add_text(make("کتابخانه دانشگاه"), "متن دیگر")
        self.add_text(make("کتابخانه دانشگاه و شهر"), "كتابخانه دانشگاه")
        self.add_text(make("کتابخانه"), "دانشگاه")
        split = make("دو قالب")
        self.add_text(split, "کتابخانه")
        self.add_text(split, "دانشگاه", file_type="epub")
        terms = {"search": "كتابخ دانش"}
        self.assertEqual(self.search(terms).data["count"], 2)
        results = self.search({**terms, "in_text": "true", "ordering": "title"}).data
        self.assertEqual(results["count"], 3)
        self.assertEqual({row["title"]: row["matched_in"] for row in results["results"]}, {
            "متن مستقل": ["text"], "کتابخانه دانشگاه": ["metadata"],
            "کتابخانه دانشگاه و شهر": ["metadata", "text"],
        })

    def test_old_non_done_and_deleted_files_are_ignored(self):
        for state in (FileVersion.ExtractionStatus.NO_TEXT, FileVersion.ExtractionStatus.FAILED):
            self.add_text(make(state), "واژه", state=state)
        self.add_text(make("نسخه قدیمی"), "واژه", current=False)
        self.add_text(make("منبع حذف‌شده", is_deleted=True), "واژه")
        self.add_text(make("منبع ناپیدا", policy=P.CONFIDENTIAL), "واژه")
        self.add_text(make("واژه روی عنوان"), "متن دیگر", state=FileVersion.ExtractionStatus.FAILED)
        self.assertEqual(
            self.titles({"search": "واژه", "in_text": "true"}), ["واژه روی عنوان"],
        )

    def test_text_requires_read_and_cannot_change_rank_without_permission(self):
        confidential = make("کتاب", policy=P.CONFIDENTIAL)
        public = make("کتاب")
        self.add_text(confidential, "کتاب " * 20 + "نایاب")
        reader = make_user("text_reader")
        grant = AccessGrant.objects.create(user=reader, resource=confidential, operation="download")
        self.client.force_authenticate(reader)

        match = {"search": "کتاب", "in_text": "true"}
        results = self.search(match).data["results"]
        self.assertEqual([(row["id"], row["matched_in"]) for row in results], [
            (str(public.pk), ["metadata"]), (str(confidential.pk), ["metadata"]),
        ])
        self.assertEqual(self.search({**match, "search": "نایاب"}).data["count"], 0)

        grant.operation = "read"
        grant.save(update_fields=["operation"])
        results = self.search(match).data["results"]
        self.assertEqual(results[0]["id"], str(confidential.pk))
        self.assertEqual(results[0]["matched_in"], ["metadata", "text"])
        self.assertEqual(self.search({**match, "search": "نایاب"}).data["count"], 1)


    def test_text_search_combines_with_accessibility_categories_and_title_order(self):
        first = Category.objects.create(name="اول")
        second = Category.objects.create(name="دوم")
        text_match = make("Zulu", policy=P.CONFIDENTIAL)
        text_match.categories.add(first, second)
        self.add_text(text_match, "university")
        metadata_match = make("Alpha university")
        metadata_match.categories.add(second)
        self.add_text(make("Other category"), "university")
        user = make_user("text_category_reader")
        for category in (first, second):
            AccessGrant.objects.create(user=user, category=category, operation="read")
        self.client.force_authenticate(user)

        # A visible, download-only source can pass the accessibility filter, but
        # should not appear when the search terms are only in its file text.
        download_only = make("Download only", policy=P.CONFIDENTIAL)
        third = Category.objects.create(name="سوم")
        inaccessible = make("Subscription university", policy=P.SUBSCRIPTION)
        inaccessible.categories.add(third)
        download_only.categories.add(third)
        self.add_text(download_only, "university")
        AccessGrant.objects.create(user=user, resource=download_only, operation="download")
        response = self.search({
            "search": "univ", "in_text": "true", "accessible": "true",
            "category": [first.pk, second.pk, third.pk], "ordering": "title",
        })
        self.assertEqual(response.data["count"], 2)
        self.assertEqual(
            [(row["title"], row["matched_in"]) for row in response.data["results"]],
            [("Alpha university", ["metadata"]), ("Zulu", ["text"])],
        )

        self.client.force_authenticate(make_user("text_category_librarian", "librarian"))
        results = self.search({"search": "univ", "in_text": "true"}).data["results"]
        self.assertIn((str(text_match.pk), ["text"]), [
            (row["id"], row["matched_in"]) for row in results
        ])


class IndexFreshnessTests(SearchTestBase):
    def test_title_change_reindexes_and_old_word_disappears(self):
        resource = make("عنوان قدیمی")
        resource.title = "عنوان جدید"
        resource.save()
        self.assertEqual(self.titles({"search": "جدید"}), ["عنوان جدید"])
        self.assertEqual(self.titles({"search": "قدیمی"}), [])

    def test_authors_change_and_rename_reindex(self):
        resource = make("کتابی بی‌نام")
        author = Author.objects.create(name="سارا احمدی")
        resource.authors.add(author)
        self.assertEqual(self.titles({"search": "احمدی"}), ["کتابی بی‌نام"])
        author.name = "سارا کریمی"
        author.save()
        self.assertEqual(self.titles({"search": "احمدی"}), [])
        self.assertEqual(self.titles({"search": "کریمی"}), ["کتابی بی‌نام"])
        resource.authors.remove(author)
        self.assertEqual(self.titles({"search": "کریمی"}), [])

    def test_status_only_save_does_not_rebuild_the_index(self):
        resource = make("کتاب پایدار")
        Resource.objects.filter(pk=resource.pk).update(search_text="نشانه")
        resource.status = Resource.Status.ARCHIVED
        resource.save(update_fields=["status", "updated_at"])
        resource.refresh_from_db()
        self.assertEqual(resource.search_text, "نشانه")           # بازسازی نشد

    def test_rebuild_does_not_touch_updated_at(self):
        resource = make("کتاب")
        before = Resource.objects.get(pk=resource.pk).updated_at
        rebuild_resource_index(resource.pk)
        self.assertEqual(Resource.objects.get(pk=resource.pk).updated_at, before)

    def test_rebuild_command_restores_missing_index(self):
        make("کتاب گم‌شده در نمایه")
        Resource.objects.update(search_text="", search_vector=None)
        self.assertEqual(self.titles({"search": "گم‌شده"}), [])
        call_command("rebuild_search_index")
        self.assertEqual(self.titles({"search": "گم‌شده"}), ["کتاب گم‌شده در نمایه"])


class CalendarAndOrderingTests(SearchTestBase):
    def setUp(self):
        self.s1390 = make("Alpha", calendar="shamsi", publication_year=1390)
        self.s1380 = make("Bravo", calendar="shamsi", publication_year=1380)
        self.s_none = make("Charlie", calendar="shamsi")
        self.g1990 = make("Delta", calendar="gregorian", publication_year=1990)

    def test_calendar_filter_and_year_range(self):
        self.assertEqual(
            set(self.titles({"calendar": "shamsi"})), {"Alpha", "Bravo", "Charlie"})
        self.assertEqual(
            self.titles({"calendar": "shamsi", "year_from": "1385", "year_to": "1395"}), ["Alpha"])
        self.assertEqual(
            set(self.titles({"calendar": "shamsi", "year_to": "1385"})), {"Bravo"})

    def test_years_of_different_calendars_are_never_compared(self):
        self.assertEqual(
            self.titles({"calendar": "gregorian", "year_from": "1380", "year_to": "1395"}), [])
        self.assertEqual(
            self.titles({"calendar": "gregorian", "year_from": "1980", "year_to": "2000"}), ["Delta"])

    def test_invalid_year_and_calendar_values(self):
        cases = [
            ({"year_from": "1380"}, "calendar"),
            ({"calendar": "jalali"}, "calendar"),
            ({"calendar": "shamsi", "year_from": "abc"}, "year_from"),
            ({"calendar": "shamsi", "year_to": "0"}, "year_to"),
            ({"calendar": "shamsi", "year_from": "2201"}, "year_from"),
            ({"calendar": "shamsi", "year_from": "١٣٩٠"}, "year_from"),
            ({"calendar": "shamsi", "year_from": "1400", "year_to": "1390"}, "year_to"),
        ]
        for query, key in cases:
            with self.subTest(query=query):
                response = self.get(query)
                self.assertEqual(response.status_code, 400)
                self.assertIn(key, response.data["errors"])

    def test_several_errors_are_reported_together(self):
        response = self.get({"search": "ا", "calendar": "jalali", "accessible": "x"})
        self.assertEqual(response.status_code, 400)
        self.assertTrue({"search", "calendar", "accessible"} <= set(response.data["errors"]))

    def test_ordering(self):
        self.assertEqual(
            self.titles({"ordering": "title"}), ["Alpha", "Bravo", "Charlie", "Delta"])
        self.assertEqual(
            self.titles({"ordering": "-title"}), ["Delta", "Charlie", "Bravo", "Alpha"])
        self.assertEqual(
            self.titles({"ordering": "publication_year", "calendar": "shamsi"}),
            ["Bravo", "Alpha", "Charlie"])                        # مقدار خالی آخر
        self.assertEqual(
            self.titles({"ordering": "-publication_year", "calendar": "shamsi"}),
            ["Alpha", "Bravo", "Charlie"])
        self.assertEqual(self.titles()[0], "Delta")               # پیش‌فرض: -created_at

    def test_invalid_ordering_values(self):
        for query in (
            {"ordering": "bogus"},
            {"ordering": "relevance"},
            {"ordering": "publication_year"},
        ):
            with self.subTest(query=query):
                response = self.get(query)
                self.assertEqual(response.status_code, 400)
                self.assertIn("ordering", response.data["errors"])


class AccessibleFilterTests(SearchTestBase):
    def test_accessible_filter_matches_access_context(self):
        category = Category.objects.create(name="علوم")
        plan = Plan.objects.create(name="ماهانه", duration_days=30)
        plan.covered_categories.add(category)
        make("عمومی", policy=P.PUBLIC)
        make("اعضا", policy=P.REGISTERED)
        make("اشتراک بدون پوشش", policy=P.SUBSCRIPTION)
        covered = make("اشتراک با پوشش", policy=P.SUBSCRIPTION)
        covered.categories.add(category)
        make("محدود", policy=P.RESTRICTED)
        confidential = make("محرمانه", policy=P.CONFIDENTIAL)
        make("پیش‌نویس", status=Resource.Status.DRAFT)

        now = timezone.now()
        regular = make_user("s_regular")
        subscriber = make_user("s_subscriber")
        Subscription.objects.create(
            user=subscriber, plan=plan, status="active",
            start_date=now - timedelta(days=1), end_date=now + timedelta(days=29))
        holder = make_user("s_holder")
        AccessGrant.objects.create(user=holder, resource=confidential, operation="download")
        AccessGrant.objects.create(user=holder, category=category, operation="view_info")
        librarian = make_user("s_librarian", "librarian")

        expected_titles = {
            "guest": {"عمومی"},
            "regular": {"عمومی", "اعضا"},
            "subscriber": {"عمومی", "اعضا", "اشتراک با پوشش"},
            "holder": {"عمومی", "اعضا", "محرمانه"},
        }
        operations = (AccessGrant.Operation.READ, AccessGrant.Operation.DOWNLOAD)
        for label, user in [
            ("guest", None), ("regular", regular), ("subscriber", subscriber),
            ("holder", holder), ("librarian", librarian),
        ]:
            with self.subTest(user=label):
                client = APIClient()
                if user is not None:
                    client.force_authenticate(user)
                got = self.search({"accessible": "true"}, client).data["results"]
                ctx = access.AccessContext(user if user is not None else AnonymousUser())
                expected_ids = {
                    str(r.pk) for r in Resource.objects.all()
                    if ctx.can_see(r) and any(ctx.allows(r, op) for op in operations)
                }
                self.assertEqual({item["id"] for item in got}, expected_ids)
                if label in expected_titles:
                    self.assertEqual({item["title"] for item in got}, expected_titles[label])

    def test_accessible_false_and_invalid_value(self):
        make("عمومی")
        make("اعضا", policy=P.REGISTERED)
        user = APIClient()
        user.force_authenticate(make_user("s_plain"))
        self.assertEqual(self.search({"accessible": "false"}, user).data["count"], 2)
        response = self.get({"accessible": "maybe"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("accessible", response.data["errors"])


@override_settings(RESOURCE_LIST_THROTTLE_RATE="3/min", RESOURCE_TEXT_SEARCH_THROTTLE_RATE="2/min")
class ThrottleTests(APITestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    def test_list_is_throttled_after_the_limit(self):
        for _ in range(3):
            self.assertEqual(self.client.get(URL).status_code, 200)
        response = self.client.get(URL)
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.data["code"], "throttled")
        self.assertIn("retry_after", response.data)

    def test_text_search_has_its_own_stricter_limit(self):
        for _ in range(2):
            self.assertEqual(self.client.get(URL, {"in_text": "true"}).status_code, 200)
        self.assertEqual(self.client.get(URL, {"in_text": "true"}).status_code, 429)
        self.assertEqual(self.client.get(URL).status_code, 200)    # سهمیه‌ی عادی جداست

    def test_detail_is_not_throttled(self):
        resource = make("کتاب")
        for _ in range(6):
            self.assertEqual(self.client.get(f"{URL}{resource.pk}/").status_code, 200)

    def test_each_authenticated_user_has_a_separate_limit(self):
        first, second = APIClient(), APIClient()
        first.force_authenticate(make_user("t_first"))
        second.force_authenticate(make_user("t_second"))
        for _ in range(3):
            self.assertEqual(first.get(URL).status_code, 200)
        self.assertEqual(first.get(URL).status_code, 429)
        self.assertEqual(second.get(URL).status_code, 200)
