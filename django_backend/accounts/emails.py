"""The two emails the site sends, and the signed links inside them."""
import logging
from html import escape

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.core import signing
from django.core.mail import EmailMultiAlternatives
from django.urls import reverse
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode

from .models import User

log = logging.getLogger(__name__)
VERIFY_SALT = "seatsense.verify-email"


# ---- email verification: a signed {user id, email} that lasts VERIFY_EMAIL_MAX_AGE ----
def make_verify_token(user: User) -> str:
    return signing.dumps({"uid": user.pk, "email": user.email}, salt=VERIFY_SALT)


def read_verify_token(token: str) -> User | None:
    try:
        data = signing.loads(token, salt=VERIFY_SALT, max_age=settings.VERIFY_EMAIL_MAX_AGE)
    except signing.BadSignature:   # also covers SignatureExpired
        return None
    return User.objects.filter(pk=data.get("uid"), email=data.get("email")).first()


# ---- password reset: Django's token, void once the password changes or after 15 min ----
def make_reset_params(user: User) -> tuple[str, str]:
    return urlsafe_base64_encode(force_bytes(user.pk)), default_token_generator.make_token(user)


def read_reset_params(uid: str, token: str) -> User | None:
    try:
        user = User.objects.get(pk=force_str(urlsafe_base64_decode(uid)))
    except (User.DoesNotExist, ValueError, TypeError, OverflowError):
        return None
    return user if default_token_generator.check_token(user, token) else None


# ---- sending ----
def _send(user: User, subject: str, intro: str, button: str, link: str, outro: str) -> None:
    name = user.full_name or "there"
    text = f"Hi {name},\n\n{intro}\n\n{link}\n\n{outro}\n\nSeatSense · Herald College"
    html = f"""<div style="font-family:Inter,Arial,sans-serif;color:#27272a;max-width:480px">
  <p style="font-size:20px;font-weight:700;margin:0 0 16px">Seat<span style="color:#0891b2">Sense</span></p>
  <p>Hi {escape(name)},</p>
  <p>{escape(intro)}</p>
  <p><a href="{escape(link)}" style="display:inline-block;background:#0891b2;color:#fff;
     text-decoration:none;font-weight:600;padding:12px 24px;border-radius:12px">{escape(button)}</a></p>
  <p style="color:#71717a;font-size:14px">{escape(outro)}</p>
</div>"""
    msg = EmailMultiAlternatives(subject, text, settings.DEFAULT_FROM_EMAIL, [user.email])
    msg.attach_alternative(html, "text/html")
    msg.send()
    if "console" in settings.EMAIL_BACKEND:
        # The console prints emails with "=" line breaks inside long links, which breaks
        # copy-paste. Print the link once, clean, so it can be opened directly.
        print("\n>>> DEV EMAIL LINK for " + user.email + " (" + subject + "):\n" + link + "\n", flush=True)
    log.info("sent '%s' to user %s", subject, user.pk)


def send_verify_email(user: User) -> None:
    link = settings.SITE_URL + reverse("verify", args=[make_verify_token(user)])
    _send(user, "Verify your SeatSense account",
          "Thanks for signing up. Confirm this is your college email to start booking seats.",
          "Verify email", link, "The link works for 24 hours. If you did not sign up, ignore this email.")


def send_reset_email(user: User) -> None:
    uid, token = make_reset_params(user)
    link = settings.SITE_URL + reverse("reset", args=[uid, token])
    _send(user, "Reset your SeatSense password",
          "Someone (hopefully you) asked to reset your password. Choose a new one here:",
          "Set a new password", link,
          "The link expires in 15 minutes. If you did not ask for this, ignore this email.")
