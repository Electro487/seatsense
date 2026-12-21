"""Send Django emails through Resend's HTTP API (https://resend.com).

Same idea as accounts/email_backend.py in the xoventra project, but with the standard
library instead of the `resend` package. Used when RESEND_API_KEY is set.
"""
import json
import logging
import urllib.request

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.core.mail.backends.base import BaseEmailBackend

log = logging.getLogger(__name__)
RESEND_URL = "https://api.resend.com/emails"


class ResendEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        api_key = getattr(settings, "RESEND_API_KEY", "")
        if not api_key:
            if not self.fail_silently:
                raise ValueError("RESEND_API_KEY is not set")
            return 0
        sent = 0
        for message in email_messages:
            payload = {
                "from": message.from_email or settings.DEFAULT_FROM_EMAIL,
                "to": message.to,
                "subject": message.subject,
                "text": message.body,
            }
            if isinstance(message, EmailMultiAlternatives):
                for content, mimetype in message.alternatives:
                    if mimetype == "text/html":
                        payload["html"] = content
            req = urllib.request.Request(
                RESEND_URL, data=json.dumps(payload).encode(), method="POST",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    resp.read()
                sent += 1
            except Exception as exc:  # network or API error
                log.error("Resend could not send to %s: %s", message.to, exc)
                if not self.fail_silently:
                    raise
        return sent
