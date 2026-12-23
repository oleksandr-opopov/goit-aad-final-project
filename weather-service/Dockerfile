# weather-service: обгортка Open-Meteo для tool get_weather. Єдина служба з виходом в egress для погоди.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

RUN useradd --create-home --uid 10001 app
WORKDIR /app

COPY weather-service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY weather-service/app.py ./app.py

USER 10001
EXPOSE 8700
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8700"]
