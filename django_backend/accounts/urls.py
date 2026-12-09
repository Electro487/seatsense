from django.urls import path

from . import views

urlpatterns = [
    path("login/", views.login_view, name="login"),
    path("register/", views.register_view, name="register"),
    path("logout/", views.logout_view, name="logout"),
    path("verify/<str:token>/", views.verify_view, name="verify"),
    path("resend-verification/", views.resend_verification, name="resend_verification"),
    path("forgot-password/", views.forgot_view, name="forgot"),
    path("check-email/", views.check_email_view, name="check_email"),
    path("reset/<str:uid>/<str:token>/", views.reset_view, name="reset"),
    path("admin-login/", views.admin_login_view, name="admin_login"),
]
