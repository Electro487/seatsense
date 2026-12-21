from django.urls import path

from . import views

urlpatterns = [
    path("", views.index, name="index"),
    path("map/", views.seat_map, name="map"),
    path("live/", views.live, name="live"),        # old address -> /map/?view=2d
    path("room/", views.room, name="room"),        # old address -> /map/
    path("bookings/", views.bookings, name="bookings"),
    path("console/", views.console, name="console"),
]
