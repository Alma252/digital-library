import itertools
import re
from collections import namedtuple

from django.conf import settings
from django.db import connection

from . import access
from .models import Resource
from .text_normalize import normalize_fa

MIN_SIMILARITY = 0.35
MAX_UNMATCHED = 3
CANDIDATES_PER_WORD = 3
DEFAULT_MAX_RESOURCES = 5000
TYPE_ORDER = {"title": 0, "author": 1, "keyword": 2}

# جداکننده‌ها فقط فاصله و علامت‌های نگارشی‌اند؛ اعراب و نیم‌فاصله داخل کلمه می‌مانند
_SPLIT = re.compile(r"[\s\u00a0.,;:!?()\[\]{}\"'«»<>/\\|،؛؟\-–—_]+")
_KEYWORD_SPLIT = re.compile(r"[،,;؛\n|]+")

Entity = namedtuple("Entity", "text type pairs")


def word_pairs(text):
    """[(املای اصلی، شکل نرمال)] برای هر کلمه. نرمال‌سازی فقط برای مقایسه است."""
    pairs = []
    for piece in _SPLIT.split(text or ""):
        if not piece:
            continue
        norm = normalize_fa(piece)
        if norm and any(ch.isalnum() for ch in norm):
            pairs.append((piece, norm))
    return pairs


def visible_entities(ctx):
    """عنوان، نویسنده و کلمه‌ی کلیدیِ منابعی که همین کاربر مجاز به دیدن‌شان است (قاعده‌ی فهرست)."""
    limit = getattr(settings, "SUGGEST_MAX_RESOURCES", DEFAULT_MAX_RESOURCES)
    resources = (
        Resource.objects.filter(is_deleted=False)
        .filter(access.listing_q(ctx))
        .distinct()
        .order_by("id")
        .only("id", "title", "keywords")
        .prefetch_related("authors")[:limit]
    )
    seen = set()
    entities = []

    def add(text, kind):
        text = (text or "").strip()
        pairs = word_pairs(text)
        if not pairs:
            return
        key = (kind, " ".join(norm for _, norm in pairs))
        if key in seen:
            return
        seen.add(key)
        entities.append(Entity(text, kind, pairs))

    for resource in resources:
        add(resource.title, "title")
        for author in resource.authors.all():
            add(author.name, "author")
        for phrase in _KEYWORD_SPLIT.split(resource.keywords or ""):
            add(phrase, "keyword")
    return entities


def build_related(entities, query_norms, limit):
    """آخرین کلمه‌ی q باید پیشوند یکی از کلمه‌های مورد باشد؛ مواردی که همه‌ی کلمه‌ها را دارند اول می‌آیند."""
    last = query_norms[-1]
    scored = []
    for entity in entities:
        words = [norm for _, norm in entity.pairs]
        if not any(word.startswith(last) for word in words):
            continue
        matches_all = all(
            any(word.startswith(norm) for word in words) for norm in query_norms
        )
        scored.append(
            (not matches_all, TYPE_ORDER[entity.type], len(entity.text), entity.text, entity)
        )
    scored.sort(key=lambda item: item[:4])
    return [{"text": item[4].text, "type": item[4].type} for item in scored[:limit]]


def build_vocabulary(entities):
    vocab = {}
    for entity in entities:
        for display, norm in entity.pairs:
            info = vocab.get(norm)
            if info is None:
                vocab[norm] = {"display": display, "sources": {entity.type}}
            else:
                info["display"] = min(info["display"], display)
                info["sources"].add(entity.type)
    return vocab


def similar_words(word, vocabulary, limit):
    """نزدیک‌ترین کلمه‌ها با شباهت سه‌حرفی خود PostgreSQL (pg_trgm)؛ [(کلمه، شباهت)]."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT v, similarity(v, %s) AS score FROM unnest(%s::text[]) AS v "
            "WHERE similarity(v, %s) >= %s::real ORDER BY score DESC, v LIMIT %s",
            [word, list(vocabulary), word, MIN_SIMILARITY, limit],
        )
        return cursor.fetchall()


def build_corrections(query_pairs, vocab, limit):
    if not vocab:
        return []
    unmatched = [
        index for index, (_, norm) in enumerate(query_pairs)
        if not any(word.startswith(norm) for word in vocab)
    ]
    if not unmatched or len(unmatched) > MAX_UNMATCHED:
        return []
    words = list(vocab)
    options = []
    for index in unmatched:
        found = similar_words(query_pairs[index][1], words, CANDIDATES_PER_WORD)
        if not found:
            return []  # وقتی یکی از کلمه‌ها اصلاح‌ناپذیر است، اصلاح نیمه‌کاره نمی‌دهیم
        options.append([(index, word, float(score)) for word, score in found])

    phrases = {}
    for combo in itertools.product(*options):
        replacement = {index: word for index, word, _ in combo}
        score = sum(item[2] for item in combo) / len(combo)
        tokens = [
            vocab[replacement[i]]["display"] if i in replacement else query_pairs[i][0]
            for i in range(len(query_pairs))
        ]
        text = " ".join(tokens)
        first = vocab[combo[0][1]]
        source = min(first["sources"], key=lambda s: TYPE_ORDER[s])
        if text not in phrases or phrases[text][0] < score:
            phrases[text] = (score, source)
    ranked = sorted(phrases.items(), key=lambda item: (-item[1][0], item[0]))
    return [{"text": text, "source": source} for text, (_, source) in ranked[:limit]]


def suggest(ctx, query_pairs, limit):
    entities = visible_entities(ctx)
    norms = [norm for _, norm in query_pairs]
    return {
        "corrections": build_corrections(query_pairs, build_vocabulary(entities), limit),
        "related": build_related(entities, norms, limit),
    }
