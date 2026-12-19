from io import StringIO

from django.core.management import call_command
from django.test import TestCase

from .models import Category, Resource


class BookTopicsTests(TestCase):
    def test_existing_tree_and_assignments_are_preserved(self):
        old = Category.objects.create(name="موضوع سفارشی")
        child = Category.objects.create(name="كامپيوتر", parent=old)
        book = Resource.objects.create(title="مثال")
        book.categories.add(child)
        for _ in range(2):
            call_command("add_book_topics", stdout=StringIO())
        child.refresh_from_db()
        self.assertEqual(child.parent_id, old.id)
        self.assertEqual(book.categories.get(), child)
        self.assertFalse(Category.objects.filter(name="کامپیوتر").exists())
        self.assertEqual(Category.objects.get(name="شعر").parent.name, "ادبیات")
