from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIClient, APITestCase

from users.models import User

from .models import AccessGrant, Author, Category, LibrarianScope, Resource, UsageEvent
from .suggest import similar_words, word_pairs

P = Resource.AccessPolicy
S = Resource.Status
URL = "/api/resources/suggest/"
PASSWORD = "Str0ng-Pass-123"
ZWNJ = "\u200c"


def make_user(name, role="user"):
    return User.objects.create_user(name, f"{name}@example.com", PASSWORD, role=role)


def make(title, authors=(), keywords="", status=S.PUBLISHED, policy=P.PUBLIC, **fields):
    resource = Resource.objects.create(
        title=title, keywords=keywords, status=status, access_policy=policy, **fields)
    for name in authors:
        author, _ = Author.objects.get_or_create(name=name)
        resource.authors.add(author)
    return resource


class WordPairsTests(SimpleTestCase):
    def test_splits_on_whitespace_and_punctuation_and_normalizes_each_word(self):
        self.assertEqual(
            word_pairs(f"می{ZWNJ}خواهم، یاد  بگیرم!"),
            [(f"می{ZWNJ}خواهم", "میخواهم"), ("یاد", "یاد"), ("بگیرم", "بگیرم")])

    def test_digits_and_diacritics_stay_inside_words(self):
        self.assertEqual(word_pairs("سال ۱۳۹۰"), [("سال", "سال"), ("۱۳۹۰", "1390")])
        self.assertEqual(word_pairs("م\u064fعاصر"), [("م\u064fعاصر", "معاصر")])

    def test_only_punctuation_or_empty_has_no_words(self):
        self.assertEqual(word_pairs("!!! ... ،"), [])
        self.assertEqual(word_pairs(None), [])
        self.assertEqual(word_pairs(""), [])


class TrigramDatabaseTests(APITestCase):
    def test_pg_trgm_understands_persian_letters(self):
        found = similar_words("تاریح", ["تاریخ", "ایران"], 5)
        self.assertEqual(
            [word for word, _ in found], ["تاریخ"],
            "pg_trgm حروف فارسی را حرف نمی‌داند؛ lc_ctype دیتابیس را با SHOW lc_ctype بررسی کنید.")
        self.assertGreaterEqual(found[0][1], 0.35)

    def test_distant_words_and_empty_vocabulary_give_nothing(self):
        self.assertEqual(similar_words("تاریح", ["معاصر"], 5), [])
        self.assertEqual(similar_words("تاریح", [], 5), [])


class SuggestBase(APITestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.admin = make_user("g_admin", "admin")
        self.librarian = make_user("g_lib", "librarian")
        self.reader = make_user("g_reader", "user")
        make("تاریخ معاصر ایران", authors=["حسین مرادی"], keywords=f"تاریخ{ZWNJ}نگاری، ایران نوین")
        make("کتابخانه دیجیتال", authors=["سارا احمدی"], keywords="کتابخانه، آرشیو")
        self.draft = make(f"اسرارآمیز پیش{ZWNJ}نویس", authors=["نویسنده پنهان"], status=S.DRAFT)
        self.secret = make("سندمحرمانه ویژه", policy=P.CONFIDENTIAL)
        make("حذف‌شده نمونه", is_deleted=True)

    def ask(self, q=None, user=None, expect=200, **query):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user)
        params = dict(query)
        if q is not None:
            params["q"] = q
        response = client.get(URL, params)
        self.assertEqual(response.status_code, expect, response.data)
        return response.data


class RelatedTests(SuggestBase):
    def test_prefix_of_the_last_word_finds_titles_and_keywords_in_spelling_as_stored(self):
        data = self.ask("تار")
        self.assertEqual(data["related"], [
            {"text": "تاریخ معاصر ایران", "type": "title"},
            {"text": f"تاریخ{ZWNJ}نگاری", "type": "keyword"},
        ])
        self.assertEqual(data["corrections"], [])

    def test_arabic_letters_in_the_query_are_normalized(self):
        data = self.ask("كتابخانه")
        self.assertEqual(data["related"], [
            {"text": "کتابخانه دیجیتال", "type": "title"},
            {"text": "کتابخانه", "type": "keyword"},
        ])
        self.assertEqual(data["corrections"], [])

    def test_author_names_are_suggested(self):
        self.assertEqual(self.ask("مرا")["related"], [{"text": "حسین مرادی", "type": "author"}])

    def test_keyword_phrase_and_multi_word_query(self):
        data = self.ask("ایران نو")
        self.assertEqual(data["related"], [{"text": "ایران نوین", "type": "keyword"}])
        self.assertEqual(data["corrections"], [])
        self.assertEqual(
            self.ask("ایران")["related"],
            [{"text": "تاریخ معاصر ایران", "type": "title"}, {"text": "ایران نوین", "type": "keyword"}])

    def test_entities_matching_every_word_come_before_those_matching_only_the_last(self):
        make("نوسازی شهری")
        data = self.ask("ایران نو")
        self.assertEqual(data["related"], [
            {"text": "ایران نوین", "type": "keyword"},
            {"text": "نوسازی شهری", "type": "title"},
        ])

    def test_response_shape_query_echo_and_empty_result(self):
        data = self.ask("  تاریح معاصر ")
        self.assertEqual(set(data), {"query", "corrections", "related"})
        self.assertEqual(data["query"], "تاریح معاصر")
        self.assertEqual(
            self.ask("زززززز"), {"query": "زززززز", "corrections": [], "related": []})

    def test_limit_default_custom_and_cap(self):
        for index in range(1, 13):
            make(f"درخت {index:02d}")
        expected = [f"درخت {index:02d}" for index in range(1, 11)]
        self.assertEqual([i["text"] for i in self.ask("درخ")["related"]], expected[:5])
        self.assertEqual(len(self.ask("درخ", limit="3")["related"]), 3)
        self.assertEqual(len(self.ask("درخ", limit="500")["related"]), 10)

    def test_duplicates_are_collapsed_after_normalization(self):
        make("یکتا نمونه")
        make("یکتا  نمونه")
        make("يكتا نمونه")
        self.assertEqual(len(self.ask("یکتا")["related"]), 1)

    def test_suggesting_never_creates_usage_events(self):
        self.ask("تار")
        self.assertEqual(UsageEvent.objects.count(), 0)


class CorrectionTests(SuggestBase):
    def test_a_typo_in_a_title_word_is_corrected_with_its_source(self):
        data = self.ask("تاریح معاصر")
        self.assertEqual(data["corrections"], [{"text": "تاریخ معاصر", "source": "title"}])
        self.assertEqual(data["query"], "تاریح معاصر")

    def test_author_and_keyword_sources(self):
        self.assertEqual(self.ask("مرادا")["corrections"], [{"text": "مرادی", "source": "author"}])
        self.assertEqual(self.ask("آرشیف")["corrections"], [{"text": "آرشیو", "source": "keyword"}])

    def test_two_typos_are_corrected_together(self):
        self.assertEqual(
            self.ask("تاریح مرادا")["corrections"], [{"text": "تاریخ مرادی", "source": "title"}])

    def test_words_that_need_no_correction_keep_the_typed_spelling(self):
        typed = "تاریح م\u064fعاصر"
        self.assertEqual(
            self.ask(typed)["corrections"], [{"text": "تاریخ م\u064fعاصر", "source": "title"}])

    def test_no_correction_when_all_words_match_are_too_far_or_too_many(self):
        self.assertEqual(self.ask("تاریخ معاصر")["corrections"], [])
        self.assertEqual(self.ask("زززززز")["corrections"], [])
        self.assertEqual(self.ask("اااا بببب ججج ددد")["corrections"], [])
        self.assertEqual(self.ask("تاریح زززززز")["corrections"], [])


class VisibilityTests(SuggestBase):
    def test_hidden_resources_never_leak_for_guests_and_regular_users(self):
        for user in (None, self.reader):
            with self.subTest(user=getattr(user, "username", "guest")):
                self.assertEqual(self.ask("اسرار", user)["related"], [])
                self.assertEqual(self.ask("سندمحر", user)["related"], [])
                self.assertEqual(self.ask("سندمحرمانع", user)["corrections"], [])
                hidden = self.ask("نویسنده", user)
                self.assertEqual(hidden["related"], [])
                for item in hidden["corrections"]:
                    self.assertNotIn("پنهان", item["text"])

    def test_staff_see_drafts_and_confidential_but_never_deleted_resources(self):
        for staff in (self.admin, self.librarian):
            with self.subTest(user=staff.username):
                self.assertEqual(
                    self.ask("اسرار", staff)["related"],
                    [{"text": f"اسرارآمیز پیش{ZWNJ}نویس", "type": "title"}])
                self.assertEqual(
                    self.ask("سندمحرمانع", staff)["corrections"],
                    [{"text": "سندمحرمانه", "source": "title"}])
                gone = self.ask("حذف‌شده", staff)
                self.assertEqual((gone["related"], gone["corrections"]), ([], []))

    def test_a_specific_grant_reveals_a_confidential_title_until_it_is_revoked(self):
        from django.utils import timezone

        grant = AccessGrant.objects.create(user=self.reader, resource=self.secret, operation="view_info")
        self.assertEqual(
            self.ask("سندمحر", self.reader)["related"],
            [{"text": "سندمحرمانه ویژه", "type": "title"}])
        grant.revoked_at = timezone.now()
        grant.save()
        self.assertEqual(self.ask("سندمحر", self.reader)["related"], [])

    def test_a_scoped_librarian_only_gets_suggestions_from_resources_they_can_see(self):
        inside, outside = Category.objects.create(name="درون"), Category.objects.create(name="بیرون")
        make("درون‌محدوده پیش‌نویس", status=S.DRAFT).categories.add(inside)
        make("بیرون‌محدوده پیش‌نویس", status=S.DRAFT).categories.add(outside)
        scoped = make_user("g_scoped", "librarian")
        LibrarianScope.objects.create(user=scoped).categories.add(inside)
        self.assertEqual(
            self.ask("درون‌محدوده", scoped)["related"],
            [{"text": "درون‌محدوده پیش‌نویس", "type": "title"}])
        self.assertEqual(self.ask("بیرون‌محدوده", scoped)["related"], [])
        self.assertEqual(len(self.ask("بیرون‌محدوده", self.admin)["related"]), 1)


class ValidationAndRoutingTests(SuggestBase):
    def test_invalid_q_is_rejected_under_q(self):
        for value in (None, "", "ا", "x" * 101, "   ", "!!!", "..", "،،"):
            with self.subTest(value=value):
                data = self.ask(value, expect=400)
                self.assertEqual(data["code"], "validation_error")
                self.assertIn("q", data["errors"])

    def test_invalid_limit_is_rejected_under_limit_and_errors_are_reported_together(self):
        for value in ("0", "abc", "-1", "1.5", "١٢"):
            with self.subTest(value=value):
                self.assertIn("limit", self.ask("تار", limit=value, expect=400)["errors"])
        both = self.ask("ا", limit="abc", expect=400)
        self.assertTrue({"q", "limit"} <= set(both["errors"]))

    def test_the_route_is_not_swallowed_by_the_detail_route_and_is_get_only(self):
        resource = Resource.objects.filter(title="تاریخ معاصر ایران").get()
        self.assertEqual(self.client.get(f"/api/resources/{resource.pk}/").status_code, 200)
        self.assertEqual(self.client.get(URL, {"q": "تار"}).status_code, 200)
        for method in ("post", "put", "patch", "delete"):
            with self.subTest(method=method):
                self.assertEqual(getattr(self.client, method)(URL, {}, format="json").status_code, 405)

    def test_invalid_token_is_401(self):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        self.assertEqual(client.get(URL, {"q": "تار"}).status_code, 401)


@override_settings(RESOURCE_SUGGEST_THROTTLE_RATE="3/min")
class ThrottleTests(SuggestBase):
    def test_requests_over_the_limit_get_429_with_retry_after(self):
        for _ in range(3):
            self.ask("تار")
        client = APIClient()
        response = client.get(URL, {"q": "تار"})
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.data["code"], "throttled")
        self.assertIn("retry_after", response.data)

    def test_each_authenticated_user_has_a_separate_limit(self):
        for _ in range(3):
            self.ask("تار", self.reader)
        self.assertEqual(self.ask("تار", self.reader, expect=429)["code"], "throttled")
        self.assertEqual(len(self.ask("تار", self.admin)["related"]), 2)
