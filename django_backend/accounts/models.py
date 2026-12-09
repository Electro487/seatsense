from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """A student (registers with a college email, logs in with it) or an admin
    (is_staff, made with `manage.py createsuperuser`, logs in with a username).

    For students the username is set to the email, so Django's admin still works.
    """
    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=100, blank=True)
    student_id = models.CharField(max_length=20, unique=True, null=True, blank=True)
    email_verified = models.BooleanField(default=False)

    REQUIRED_FIELDS = ["email"]

    def save(self, *args, **kwargs):
        self.email = (self.email or "").strip().lower()
        if self.student_id:
            self.student_id = self.student_id.strip().upper()
        super().save(*args, **kwargs)

    @property
    def role(self) -> str:
        return "admin" if self.is_staff else "student"

    def __str__(self) -> str:
        return self.email or self.username
