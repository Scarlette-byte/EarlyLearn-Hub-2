FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer fonts-dejavu-core && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY services/reports/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY templates/reports /app/templates/reports
COPY services/reports /app/services/reports

ENV PYTHONPATH=/app/services/reports
EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
