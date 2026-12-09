#!/usr/bin/env python
"""Django's command-line tool for the accounts service. Run from the repo root:
    venv\\Scripts\\python.exe django_backend\\manage.py runserver 8001
"""
import os
import sys


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "seatsense_api.settings")
    from django.core.management import execute_from_command_line
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
