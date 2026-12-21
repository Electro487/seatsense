from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import User


@admin.register(User)
class SeatSenseUserAdmin(UserAdmin):
    list_display = ("email", "full_name", "student_id", "email_verified", "is_staff", "date_joined")
    list_filter = ("email_verified", "is_staff", "is_active")
    search_fields = ("email", "full_name", "student_id", "username")
    ordering = ("-date_joined",)
    fieldsets = UserAdmin.fieldsets + (
        ("SeatSense", {"fields": ("full_name", "student_id", "email_verified")}),
    )
