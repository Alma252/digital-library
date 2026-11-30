from django.contrib import admin
from .models import Author, Category, Resource, ResourceFile, FileVersion
from .models import Plan, Subscription, AccessGrant, ActivityLog

admin.site.register(Author)
admin.site.register(Category)
admin.site.register(Resource)
admin.site.register(ResourceFile)
admin.site.register(FileVersion)

admin.site.register(Plan)
admin.site.register(Subscription)
admin.site.register(AccessGrant)


@admin.register(ActivityLog)
class ActivityLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "actor", "action", "target_type", "target_id", "result")
    # سابقه نباید از پنل قابل ویرایش یا حذف باشد
    def has_add_permission(self, request): return False
    def has_change_permission(self, request, obj=None): return False
    def has_delete_permission(self, request, obj=None): return False