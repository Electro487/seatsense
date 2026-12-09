from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("live/", views.live, name="live"),
    path("console/", views.console, name="console"),
]
