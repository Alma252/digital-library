from django.contrib import admin
from .models import Author, Category, Resource, ResourceFile, FileVersion
from .models import Plan, Subscription, AccessGrant, ActivityLog
from .models import FileText, SubscriptionOperation, Tag, UsageEvent
from .models import LibrarianScope

admin.site.register(Author)
admin.site.register(Category)
admin.site.register(Resource)
admin.site.register(ResourceFile)
admin.site.register(FileVersion)

admin.site.register(Plan)
admin.site.register(Subscription)
admin.site.register(AccessGrant)

admin.site.register(Tag)
admin.site.register(SubscriptionOperation)
admin.site.register(UsageEvent)
admin.site.register(LibrarianScope)


@admin.register(ActivityLog)
class ActivityLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "actor", "action", "target_type", "target_id", "result")
    # سابقه نباید از پنل قابل ویرایش یا حذف باشد
    def has_add_permission(self, request): return False
    def has_change_permission(self, request, obj=None): return False
    def has_delete_permission(self, request, obj=None): return False

@admin.register(FileText)
class FileTextAdmin(admin.ModelAdmin):
    list_display = ("version", "char_count", "created_at")
    exclude = ("text", "normalized_text", "search_vector")   # متن کامل در پنل نمایش داده نشود