"""Forms for the account pages. Fields are optional on purpose: every check is written here,
so the messages match the Figma screens exactly."""
import re

from django import forms
from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError

from .models import User

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
STUDENT_ID_RE = re.compile(r"^[A-Z0-9]{6,20}$")


def college_email_error(email: str) -> str | None:
    domain = settings.ALLOWED_EMAIL_DOMAIN
    if not email:
        return "Enter your college email."
    if not EMAIL_RE.match(email):
        return "Enter a valid email address."
    if not email.endswith("@" + domain):
        return f"Please use your @{domain} email."
    return None


def password_errors(password: str, user: User | None = None) -> list[str]:
    """The three rules shown on the Figma "Set a new password" screen, then Django's checks."""
    missing = []
    if len(password) < 8:
        missing.append("8+ characters")
    if not re.search(r"\d", password):
        missing.append("a number")
    if not re.search(r"[A-Z]", password):
        missing.append("an uppercase letter")
    if missing:      # one short line: it has to fit under a half-width field
        return ["Needs " + ", ".join(missing[:-1]) + (" and " if len(missing) > 1 else "") + missing[-1] + "."]
    try:
        validate_password(password, user)
    except ValidationError as exc:
        return list(exc.messages)
    return []


def password_field():
    return forms.CharField(required=False, strip=False)


class RegisterForm(forms.Form):
    full_name = forms.CharField(required=False)
    student_id = forms.CharField(required=False)
    email = forms.CharField(required=False)
    password = password_field()
    confirm = password_field()
    agree = forms.BooleanField(required=False)

    def clean_full_name(self):
        name = " ".join(self.cleaned_data["full_name"].split())
        if len(name) < 2:
            raise ValidationError("Enter your full name.")
        return name

    def clean_student_id(self):
        sid = self.cleaned_data["student_id"].strip().upper()
        if not STUDENT_ID_RE.match(sid):
            raise ValidationError("Enter your student ID, e.g. NP03CS4S250001.")
        if User.objects.filter(student_id=sid).exists():
            raise ValidationError("Student ID already registered.")
        return sid

    def clean_email(self):
        email = self.cleaned_data["email"].strip().lower()
        problem = college_email_error(email)
        if problem:
            raise ValidationError(problem)
        if User.objects.filter(email__iexact=email).exists():
            raise ValidationError("An account with this email already exists. Sign in instead.")
        return email

    def clean_password(self):
        pw = self.cleaned_data["password"]
        who = User(email=self.cleaned_data.get("email", ""), full_name=self.cleaned_data.get("full_name", ""),
                   username=self.cleaned_data.get("email", ""))
        problems = password_errors(pw, who)
        if problems:
            raise ValidationError(" ".join(problems))
        return pw

    def clean_confirm(self):
        if self.cleaned_data["confirm"] != self.cleaned_data.get("password"):
            raise ValidationError("The passwords do not match.")
        return self.cleaned_data["confirm"]

    def clean_agree(self):
        if not self.cleaned_data["agree"]:
            raise ValidationError("Please agree to the seat booking rules.")
        return True


class LoginForm(forms.Form):
    email = forms.CharField(required=False)
    password = password_field()

    def clean_email(self):
        email = self.cleaned_data["email"].strip().lower()
        problem = college_email_error(email)
        if problem:
            raise ValidationError(problem)
        return email

    def clean_password(self):
        if not self.cleaned_data["password"]:
            raise ValidationError("Enter your password.")
        return self.cleaned_data["password"]


class AdminLoginForm(forms.Form):
    username = forms.CharField(required=False)
    password = password_field()

    def clean_username(self):
        if not self.cleaned_data["username"].strip():
            raise ValidationError("Enter your username.")
        return self.cleaned_data["username"].strip()

    def clean_password(self):
        if not self.cleaned_data["password"]:
            raise ValidationError("Enter your password.")
        return self.cleaned_data["password"]


class ForgotForm(forms.Form):
    email = forms.CharField(required=False)

    def clean_email(self):
        email = self.cleaned_data["email"].strip().lower()
        if not email or not EMAIL_RE.match(email):
            raise ValidationError("Enter a valid email address.")
        return email


class ResetForm(forms.Form):
    password = password_field()
    confirm = password_field()

    def __init__(self, *args, user=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.user = user

    def clean_password(self):
        problems = password_errors(self.cleaned_data["password"], self.user)
        if problems:
            raise ValidationError(" ".join(problems))
        return self.cleaned_data["password"]

    def clean_confirm(self):
        if self.cleaned_data["confirm"] != self.cleaned_data.get("password"):
            raise ValidationError("The passwords do not match.")
        return self.cleaned_data["confirm"]
