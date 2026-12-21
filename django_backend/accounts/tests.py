"""Tests for the site: pages, sign-in, registration, email verification, password reset.
Run from the repo root:
    venv\\Scripts\\python.exe django_backend\\manage.py test
Django makes a throw-away test database and keeps emails in memory.
"""
import re

from django.contrib.staticfiles import finders
from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings

from .models import User

GOOD = {"full_name": "Sujal Adhikari", "student_id": "np03cs4s250001",
        "email": "Sujal.Test@heraldcollege.edu.np", "password": "HeraldStudy#2026",
        "confirm": "HeraldStudy#2026", "agree": "on"}
EMAIL = "sujal.test@heraldcollege.edu.np"


@override_settings(SITE_URL="http://site.test", PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class SiteTests(TestCase):
    def setUp(self):
        cache.clear()   # rate-limit counters

    # ---- helpers ----
    def register(self, **change):
        return self.client.post("/register/", {**GOOD, **change})

    def link(self, pattern: str) -> str:
        return re.search(r"http://site\.test(" + pattern + ")", mail.outbox[-1].body).group(1)

    def make_verified(self):
        self.register()
        self.client.get(self.link(r"/verify/\S+"))
        self.client.cookies.clear()    # a new browser

    def sign_in(self, **change):
        return self.client.post("/login/", {"email": EMAIL, "password": GOOD["password"], **change})

    # ---- pages ----
    def test_public_pages(self):
        for url, text in [("/", "Where can I sit?"), ("/login/", "Welcome back"),
                          ("/register/", "Create your account"), ("/forgot-password/", "Forgot your password?"),
                          ("/check-email/", "Check your email"), ("/admin-login/", "Admin sign in")]:
            r = self.client.get(url)
            self.assertEqual(r.status_code, 200, url)
            self.assertContains(r, text)

    def test_seat_map_needs_login(self):
        r = self.client.get("/map/")
        self.assertRedirects(r, "/login/?next=/map/", fetch_redirect_response=False)
        self.make_verified()
        self.sign_in()
        page = self.client.get("/map/")
        self.assertContains(page, 'id="view-3d"')          # one page holds both views
        self.assertContains(page, 'id="view-2d"')

    def test_old_map_addresses_redirect(self):
        self.assertRedirects(self.client.get("/live/"), "/map/?view=2d", fetch_redirect_response=False)
        self.assertRedirects(self.client.get("/room/"), "/map/", fetch_redirect_response=False)
        self.assertRedirects(self.client.get("/live/?backend=x"), "/map/?backend=x&view=2d", fetch_redirect_response=False)

    def test_every_static_file_the_pages_use_exists(self):
        self.make_verified()
        self.sign_in()
        urls = set()
        for page in ["/", "/map/", "/bookings/", "/login/", "/register/", "/admin-login/"]:
            urls |= set(re.findall(r'(?:src|href|data-model)="(/static/[^"]+)"', self.client.get(page).content.decode()))
            urls |= set(re.findall(r'"(?:three|three/addons/)": "(/static/[^"]+)"', self.client.get(page).content.decode()))
        self.assertGreater(len(urls), 15)
        for url in urls:
            self.assertIsNotNone(finders.find(url.removeprefix("/static/")), url)
        self.assertIsNotNone(finders.find("vendor/three/addons/loaders/GLTFLoader.js"))

    def test_landing_page_uses_import_map_and_model(self):
        r = self.client.get("/")
        self.assertContains(r, 'type="importmap"')
        self.assertRegex(r.content.decode(), r'data-model="/static/models/ing_block\.glb"')
        self.assertNotContains(r, "Sign out")

    def test_404_page(self):
        r = self.client.get("/no-such-seat/")
        self.assertEqual(r.status_code, 404)
        self.assertIn("This seat doesn't exist.", r.content.decode())

    # ---- register ----
    def test_register_sends_verify_email_and_normalises(self):
        r = self.register()
        self.assertRedirects(r, "/register/", fetch_redirect_response=False)
        u = User.objects.get()
        self.assertEqual((u.email, u.username, u.student_id), (EMAIL, EMAIL, "NP03CS4S250001"))
        self.assertFalse(u.email_verified)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("/verify/", mail.outbox[0].body)
        self.assertNotIn("HeraldStudy", mail.outbox[0].body)
        page = self.client.get("/register/")
        self.assertContains(page, "Account created. Check your college email to verify.")
        self.assertNotContains(self.client.get("/register/"), "Account created")   # shown once

    def test_register_rejects_other_domains(self):
        r = self.register(email="sujaladhikari387@gmail.com")
        self.assertContains(r, "Please use your @heraldcollege.edu.np email.")
        self.assertEqual(User.objects.count(), 0)
        r = self.register(email="x@heraldcollege.edu.np.evil.com")
        self.assertContains(r, "Please use your @heraldcollege.edu.np email.")

    def test_register_password_rules(self):
        for pw, word in [("short1A", "8+ characters"), ("nouppercase1", "uppercase"), ("NoNumberHere", "number")]:
            self.assertContains(self.register(password=pw, confirm=pw), word, msg_prefix=pw)
        self.assertContains(self.register(password="Password1", confirm="Password1"), "too common")
        self.assertContains(self.register(confirm="Other#2026x"), "The passwords do not match.")

    def test_register_needs_agree_name_and_id(self):
        r = self.register(agree="", full_name=" ", student_id="ab")
        for text in ["Please agree to the seat booking rules.", "Enter your full name.", "Enter your student ID"]:
            self.assertContains(r, text)

    def test_register_duplicates(self):
        self.register()
        r = self.register(email="SUJAL.TEST@heraldcollege.edu.np", student_id="NP03CS4S259999")
        self.assertContains(r, "already exists")
        r = self.register(email="other@heraldcollege.edu.np")
        self.assertContains(r, "already registered")

    def test_register_keeps_what_was_typed_but_never_the_password(self):
        r = self.register(email="bad@gmail.com")
        self.assertContains(r, 'value="Sujal Adhikari"')
        self.assertNotContains(r, "HeraldStudy")

    # ---- verify + sign in ----
    def test_sign_in_needs_verified_email(self):
        self.register()
        r = self.sign_in()
        self.assertContains(r, "Please verify your email first")
        self.assertContains(r, "Send a new link")
        self.assertNotIn("_auth_user_id", self.client.session)
        r = self.client.get(self.link(r"/verify/\S+"), follow=True)
        self.assertContains(r, "Email verified. You can sign in now.")
        self.assertContains(r, f'value="{EMAIL}"')            # prefilled
        r = self.sign_in(email="  SUJAL.test@heraldcollege.edu.np")
        self.assertRedirects(r, "/map/", fetch_redirect_response=False)
        self.assertIn("_auth_user_id", self.client.session)
        self.assertContains(self.client.get("/"), "Hi, Sujal Adhikari")

    def test_bad_verify_link(self):
        r = self.client.get("/verify/nope/", follow=True)
        self.assertContains(r, "invalid or has expired")

    def test_resend_verification(self):
        self.register()
        self.client.post("/resend-verification/", {"email": EMAIL})
        self.assertEqual(len(mail.outbox), 2)
        self.client.post("/resend-verification/", {"email": "nobody@heraldcollege.edu.np"})
        self.assertEqual(len(mail.outbox), 2)                  # same answer, no email

    def test_wrong_password_and_unknown_email_same_answer(self):
        self.make_verified()
        a = self.sign_in(password="Wrong#2026x")
        b = self.sign_in(email="ghost@heraldcollege.edu.np", password="Wrong#2026x")
        self.assertContains(a, "Incorrect email or password.")
        self.assertContains(b, "Incorrect email or password.")

    def test_sign_in_wants_a_college_email(self):
        self.assertContains(self.sign_in(email="x@gmail.com"), "Please use your @heraldcollege.edu.np email.")

    def test_blocked_account(self):
        self.make_verified()
        User.objects.update(is_active=False)
        self.assertContains(self.sign_in(), "This account is blocked.")

    def test_next_only_inside_the_site(self):
        self.make_verified()
        r = self.sign_in(next="/live/?x=1")
        self.assertRedirects(r, "/live/?x=1", fetch_redirect_response=False)
        self.client.post("/logout/")
        r = self.sign_in(next="https://evil.example/")
        self.assertRedirects(r, "/map/", fetch_redirect_response=False)

    def test_logout_is_post_only(self):
        self.make_verified()
        self.sign_in()
        self.assertEqual(self.client.get("/logout/").status_code, 405)
        r = self.client.post("/logout/")
        self.assertRedirects(r, "/")
        self.assertNotIn("_auth_user_id", self.client.session)

    def test_csrf_is_enforced(self):
        from django.test import Client
        strict = Client(enforce_csrf_checks=True)
        self.assertEqual(strict.post("/login/", {"email": EMAIL, "password": "x"}).status_code, 403)

    def test_too_many_tries(self):
        with override_settings(AUTH_RATE_LIMIT=3):
            codes = [self.sign_in(password="Wrong#2026x").status_code for _ in range(5)]
        self.assertEqual(codes, [200, 200, 200, 429, 429])

    # ---- admin ----
    def test_admin_login_and_console(self):
        User.objects.create_user("admin.herald", "admin@example.com", "Admin#Pass2026", is_staff=True)
        r = self.client.get("/console/")
        self.assertRedirects(r, "/admin-login/?next=/console/")
        r = self.client.post("/admin-login/", {"username": "admin.herald", "password": "nope"})
        self.assertContains(r, "Incorrect username or password.")
        self.assertContains(r, "field bad", count=2)            # both fields red (Figma)
        r = self.client.post("/admin-login/", {"username": "ADMIN.herald", "password": "Admin#Pass2026"})
        self.assertRedirects(r, "/console/")
        self.assertContains(self.client.get("/console/"), "Live room view")   # the admin dashboard
        self.assertRedirects(self.client.get("/login/"), "/console/", fetch_redirect_response=False)

    def test_student_is_not_an_admin(self):
        self.make_verified()
        r = self.client.post("/admin-login/", {"username": EMAIL, "password": GOOD["password"]})
        self.assertContains(r, "Incorrect username or password.")
        self.sign_in()
        self.assertEqual(self.client.get("/console/").status_code, 302)   # sent to the admin sign-in

    # ---- password reset ----
    def test_password_reset_flow(self):
        self.make_verified()
        r = self.client.post("/forgot-password/", {"email": EMAIL})
        self.assertRedirects(r, "/check-email/")
        self.assertContains(self.client.get("/check-email/"), EMAIL)
        path = self.link(r"/reset/\S+")
        self.assertContains(self.client.get(path), "Set a new password")
        weak = self.client.post(path, {"password": "weak", "confirm": "weak"})
        self.assertContains(weak, "at least 8 characters")
        mismatch = self.client.post(path, {"password": "NewStudy#2027", "confirm": "NewStudy#2028"})
        self.assertContains(mismatch, "The passwords do not match.")
        done = self.client.post(path, {"password": "NewStudy#2027", "confirm": "NewStudy#2027"})
        self.assertContains(done, "Password updated")
        self.assertContains(done, "Continue to sign in")
        self.assertContains(self.client.get(path), "invalid or has expired")        # works once
        self.assertRedirects(self.sign_in(password="NewStudy#2027"), "/map/", fetch_redirect_response=False)
        self.client.post("/logout/")
        self.assertContains(self.sign_in(), "Incorrect email or password.")

    def test_resend_reset_link(self):
        self.make_verified()
        self.client.post("/forgot-password/", {"email": EMAIL})
        r = self.client.post("/forgot-password/", {"email": EMAIL, "again": "1"}, follow=True)
        self.assertContains(r, f"Sent another link to {EMAIL}.")
        self.assertEqual(len(mail.outbox), 3)                                       # verify + 2 resets

    def test_forgot_unknown_email_same_answer(self):
        mail.outbox.clear()
        r = self.client.post("/forgot-password/", {"email": "ghost@heraldcollege.edu.np"})
        self.assertRedirects(r, "/check-email/")
        self.assertEqual(len(mail.outbox), 0)
        self.assertContains(self.client.post("/forgot-password/", {"email": "nope"}), "Enter a valid email address.")

    def test_reset_link_expires(self):
        self.make_verified()
        self.client.post("/forgot-password/", {"email": EMAIL})
        path = self.link(r"/reset/\S+")
        with override_settings(PASSWORD_RESET_TIMEOUT=-1):
            r = self.client.get(path)
        self.assertContains(r, "invalid or has expired")
        self.assertContains(r, "Get a new link")

    def test_reset_with_garbage_link(self):
        self.assertContains(self.client.get("/reset/zz/abc-def/"), "Get a new link")
