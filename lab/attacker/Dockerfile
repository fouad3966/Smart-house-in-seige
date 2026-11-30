FROM python:3.11-slim
RUN pip install --no-cache-dir paho-mqtt==2.1.0 scapy==2.6.1
WORKDIR /app
COPY attacker.py /app/attacker.py
ENV PYTHONUNBUFFERED=1
EXPOSE 9000
CMD ["python", "/app/attacker.py", "serve"]
