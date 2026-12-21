"""Pages for sign-in, registration, email verification and password reset.

Plain Django: forms in, templates out, the login is a normal session cookie (the site and
the accounts are the same Django project, so no tokens are needed).
"""
import logging

from django.conf import settings
from django.contrib import messages
from django.contrib.auth import login, logout
from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_http_methods, require_POST

from . import emails
from .forms import AdminLoginForm, ForgotForm, LoginForm, RegisterForm, ResetForm
from .models import User

log = logging.getLogger(__name__)
BACKEND = "django.contrib.auth.backends.ModelBackend"
BAD_LOGIN = "Incorrect email or password."
BAD_ADMIN_LOGIN = "Incorrect username or password."
SLOW_DOWN = "Too many tries. Please wait a minute and try again."


# ---------------------------------------------------------------- helpers
def client_ip(request) -> str:
    """Behind Render's proxy the real visitor is the last X-Forwarded-For entry."""
    if settings.BEHIND_PROXY:
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if forwarded:
            return forwarded.split(",")[-1].strip()
    return request.META.get("REMOTE_ADDR", "?")


def too_many(request, scope: str) -> bool:
    """A soft limit on form posts per address per minute (settings.AUTH_RATE_LIMIT)."""
    key = f"rate:{scope}:{client_ip(request)}"
    cache.add(key, 0, 60)
    try:
        return cache.incr(key) > settings.AUTH_RATE_LIMIT
    except ValueError:   # the counter expired between the two calls
        return False


def home_for(user) -> str:
    return reverse("console") if user.is_staff else reverse("live")


def next_url(request, default: str) -> str:
    target = request.POST.get("next") or request.GET.get("next") or ""
    ok = url_has_allowed_host_and_scheme(target, allowed_hosts={request.get_host()},
                                         require_https=request.is_secure())
    return target if target and ok else default


def find_user(email: str) -> User | None:
    return User.objects.filter(email__iexact=email).first()


def slow_down(request, template: str, ctx: dict):
    messages.error(request, SLOW_DOWN)
    return render(request, template, ctx, status=429)


# ---------------------------------------------------------------- students
@require_http_methods(["GET", "POST"])
def login_view(request):
    if request.method == "GET" and request.user.is_authenticated:
        return redirect(home_for(request.user))
    form = LoginForm(request.POST) if request.method == "POST" else LoginForm(
        initial={"email": request.session.pop("login_email", "")})
    ctx = {"form": form, "next": request.GET.get("next", "")}
    if request.method == "POST":
        if too_many(request, "login"):
            return slow_down(request, "accounts/login.html", ctx)
        if form.is_valid():
            email, password = form.cleaned_data["email"], form.cleaned_data["password"]
            user = find_user(email)
            if user is None or not user.check_password(password):
                if user is None:
                    make_password(password)   # take the same time either way
                messages.error(request, BAD_LOGIN)
            elif not user.is_active:
                messages.error(request, "This account is blocked. Please contact the library desk.")
            elif not user.email_verified and not user.is_staff:
                messages.error(request, "Please verify your email first. Check your college inbox for the link.")
                ctx["unverified_email"] = user.email
            else:
                login(request, user, backend=BACKEND)
                return redirect(next_url(request, home_for(user)))
    return render(request, "accounts/login.html", ctx)


@require_http_methods(["GET", "POST"])
def register_view(request):
    form = RegisterForm(request.POST) if request.method == "POST" else RegisterForm()
    ctx = {"form": form}
    if request.method == "POST":
        if too_many(request, "register"):
            return slow_down(request, "accounts/register.html", ctx)
        if form.is_valid():
            d = form.cleaned_data
            try:
                with transaction.atomic():
                    user = User(username=d["email"], email=d["email"], full_name=d["full_name"],
                                student_id=d["student_id"])
                    user.set_password(d["password"])
                    user.save()
            except IntegrityError:   # two sign-ups at the same moment
                messages.error(request, "An account with this email or student ID already exists.")
                return render(request, "accounts/register.html", ctx, status=409)
            try:
                emails.send_verify_email(user)
            except Exception:
                log.exception("could not send the verification email to user %s", user.pk)
                messages.error(request, "Account created, but we could not send the email. Try Resend in a minute.")
            request.session["verify_email"] = user.email
            return redirect("register")
    else:
        ctx["pending_email"] = request.session.pop("verify_email", None)
    return render(request, "accounts/register.html", ctx)


@require_POST
def logout_view(request):
    logout(request)
    return redirect("index")


def verify_view(request, token):
    user = emails.read_verify_token(token)
    if user is None:
        messages.error(request, "This verification link is invalid or has expired. Sign in to get a new one.")
        return redirect("login")
    if not user.email_verified:
        user.email_verified = True
        user.save(update_fields=["email_verified"])
    messages.success(request, "Email verified. You can sign in now.")
    request.session["login_email"] = user.email
    return redirect("login")


@require_POST
def resend_verification(request):
    if not too_many(request, "resend"):
        user = find_user(request.POST.get("email", "").strip().lower())
        if user and user.is_active and not user.email_verified:
            try:
                emails.send_verify_email(user)
            except Exception:
                log.exception("could not send the verification email to user %s", user.pk)
    # Same answer either way, so the page cannot be used to find out who has an account.
    messages.success(request, "If that account needs verifying, a new link is on its way.")
    return redirect("login")


# ---------------------------------------------------------------- password reset
@require_http_methods(["GET", "POST"])
def forgot_view(request):
    form = ForgotForm(request.POST) if request.method == "POST" else ForgotForm()
    ctx = {"form": form}
    if request.method == "POST":
        if too_many(request, "forgot"):
            return slow_down(request, "accounts/forgot_password.html", ctx)
        if form.is_valid():
            email = form.cleaned_data["email"]
            user = find_user(email)
            if user and user.is_active and user.has_usable_password():
                try:
                    emails.send_reset_email(user)
                except Exception:
                    log.exception("could not send the reset email to user %s", user.pk)
            # Same answer whether or not the account exists.
            request.session["reset_email"] = email
            if request.POST.get("again"):
                messages.success(request, f"Sent another link to {email}.")
            return redirect("check_email")
    return render(request, "accounts/forgot_password.html", ctx)


def check_email_view(request):
    return render(request, "accounts/check_email.html", {"email": request.session.get("reset_email")})


@require_http_methods(["GET", "POST"])
def reset_view(request, uid, token):
    user = emails.read_reset_params(uid, token)
    if user is None:
        messages.error(request, "This reset link is invalid or has expired.")
        return render(request, "accounts/reset_password.html", {"form": ResetForm(), "expired": True})
    form = ResetForm(request.POST or None, user=user)
    ctx = {"form": form}
    if request.method == "POST" and form.is_valid():
        user.set_password(form.cleaned_data["password"])
        user.email_verified = True      # the link came to their inbox, so the email is theirs
        user.save(update_fields=["password", "email_verified"])
        messages.success(request, "Password updated")
        ctx["done"] = True
    return render(request, "accounts/reset_password.html", ctx)


# ---------------------------------------------------------------- admins
@require_http_methods(["GET", "POST"])
def admin_login_view(request):
    if request.method == "GET" and request.user.is_authenticated and request.user.is_staff:
        return redirect("console")
    form = AdminLoginForm(request.POST) if request.method == "POST" else AdminLoginForm()
    ctx = {"form": form}
    if request.method == "POST":
        if too_many(request, "admin"):
            return slow_down(request, "accounts/admin_login.html", ctx)
        if form.is_valid():
            name, password = form.cleaned_data["username"], form.cleaned_data["password"]
            user = (User.objects.filter(username__iexact=name).first()
                    or User.objects.filter(email__iexact=name).first())
            if user is None:
                make_password(password)
            if user and user.check_password(password) and user.is_active and user.is_staff:
                login(request, user, backend=BACKEND)
                return redirect(next_url(request, reverse("console")))
            messages.error(request, BAD_ADMIN_LOGIN)    # same message for every failure
            ctx["both_bad"] = True                      # Figma: both fields turn red
    return render(request, "accounts/admin_login.html", ctx)
