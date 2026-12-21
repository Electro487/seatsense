from django.conf import settings
from django.contrib.auth.decorators import login_required, user_passes_test
from django.shortcuts import redirect, render
from django.urls import reverse


def _page(request, template, **ctx):
    # The pages' JavaScript reads the seat backend address from <meta name="seat-backend">.
    return render(request, template, {"seat_backend": settings.SEAT_BACKEND_URL, **ctx})


def _initials(user):
    """Two letters for the round avatar: first + last name, else the first two of the email / username."""
    parts = (getattr(user, "full_name", "") or "").split()
    if len(parts) >= 2:
        return (parts[0][0] + parts[-1][0]).upper()
    base = parts[0] if parts else (user.email or user.username or "?").split("@")[0]
    return base[:2].upper()


def index(request):
    """Landing page: the scroll story with the 3D building (static/js/intro.js)."""
    return _page(request, "web/index.html")


@login_required          # signed-in students and staff only; others go to /login/?next=/map/
def seat_map(request):
    """Seat map: ONE page with the 3D view (the classroom model) and the 2D view (a seat grid);
    the 3D / 2D buttons swap them without a reload (static/js/seatmap.js). /map/?view=2d opens 2D."""
    view = "2d" if request.GET.get("view") == "2d" else "3d"
    return _page(request, "web/seatmap.html", view=view, active="map", initials=_initials(request.user))


def _to_map(request, view=None):
    """Old addresses -> /map/, keeping any other query (e.g. ?backend=... for testing)."""
    q = request.GET.copy()
    if view:
        q["view"] = view
    url = reverse("map")
    return redirect(f"{url}?{q.urlencode()}" if q else url)


def live(request):
    """Old 2D address /live/ -> /map/?view=2d."""
    return _to_map(request, "2d")


def room(request):
    """Old 3D address /room/ -> /map/."""
    return _to_map(request)


@user_passes_test(lambda u: u.is_authenticated and u.is_staff, login_url="/admin-login/")
def console(request):
    """Admin dashboard. Only the page shell (sidebar + top bar, base_admin.html) is built so far."""
    return _page(request, "web/console.html", page_title="Dashboard", active="dashboard", initials=_initials(request.user))


@login_required
def bookings(request):
    """Student 'My bookings'. Only the page shell (top bar, base_student.html) is built so far."""
    return _page(request, "web/bookings.html", active="bookings", initials=_initials(request.user))
