FROM python:3.11-slim
RUN pip install --no-cache-dir paho-mqtt==2.1.0
WORKDIR /app
COPY device.py /app/device.py
ENV PYTHONUNBUFFERED=1
CMD ["python", "/app/device.py"]
