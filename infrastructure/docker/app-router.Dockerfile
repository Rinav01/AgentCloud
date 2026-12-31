FROM python:3.11-slim

WORKDIR /app

COPY services/app-router/requirements.txt services/app-router/requirements.txt
RUN pip install --no-cache-dir -r services/app-router/requirements.txt

COPY services/app-router/src services/app-router/src

RUN useradd --uid 10001 --user-group --no-create-home app-router
USER app-router

WORKDIR /app/services/app-router/src
EXPOSE 8081 8082
CMD ["python", "main.py"]
