# The seat backend only: a small Python web server, no video, no models.
# Render builds this file (Docker web service). To try it with Docker on a computer:
#   docker build -t seat-backend .
#   docker run -p 8000:8000 -e DETECTOR_TOKEN=choose-a-long-secret seat-backend
# The same steps are checked without Docker by tools/check_deploy.py.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY main.py .
COPY backend/ backend/
COPY config/layout.json config/layout_3seat.json config/layout_6row.json config/

EXPOSE 8000
# main.py reads PORT (set by Render) itself, so no shell is needed to expand it.
CMD ["python", "main.py"]
