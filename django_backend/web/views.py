from django.conf import settings
from django.contrib.auth.decorators import login_required, user_passes_test
from django.shortcuts import render


def _page(request, template, **ctx):
    # The pages' JavaScript reads the seat backend address from <meta name="seat-backend">.
    return render(request, template, {"seat_backend": settings.SEAT_BACKEND_URL, **ctx})


def index(request):
    """Landing page: the scroll story with the 3D building (static/js/intro.js)."""
    return _page(request, "web/index.html")


@login_required          # signed-in students and staff only; others go to /login/?next=/live/
def live(request):
    """The live 2D seat map (static/js/main.js)."""
    return _page(request, "web/live.html")


@login_required          # signed-in students and staff only; others go to /login/?next=/room/
def room(request):
    """3D view of the classroom, seats coloured live (static/js/room.js). Step 1: just the
    model loaded and orbitable; no live colours or booking yet."""
    return _page(request, "web/room.html")


@user_passes_test(lambda u: u.is_authenticated and u.is_staff, login_url="/admin-login/")
def console(request):
    """Placeholder for the admin console (dashboard, seats, cameras, bookings, users, analytics)."""
    return _page(request, "web/console.html")
