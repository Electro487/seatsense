from django.conf import settings
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path
from django.views.generic import TemplateView


def health(_request):
    return JsonResponse({"status": "ok", "service": "seatsense-site"})


urlpatterns = [
    path("health", health),
    path("admin/", admin.site.urls),          # Django's own admin: manage users by hand
    path("", include("web.urls")),             # landing page, live map, admin console
    path("", include("accounts.urls")),        # login, register, password reset, admin sign-in
]

if settings.DEBUG:   # with DEBUG on Django shows its own 404 page, so look at ours here
    urlpatterns.append(path("404-preview/", TemplateView.as_view(template_name="404.html")))
