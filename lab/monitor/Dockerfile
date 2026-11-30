FROM python:3.11-slim
RUN pip install --no-cache-dir aiohttp==3.10.10 paho-mqtt==2.1.0
WORKDIR /app
COPY monitor.py /app/monitor.py
ENV PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "/app/monitor.py"]
