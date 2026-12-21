from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("live/", views.live, name="live"),
    path("room/", views.room, name="room"),
    path("console/", views.console, name="console"),
]
