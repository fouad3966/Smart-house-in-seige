FROM python:3.11-slim
# iptables: lets the SYN flood suppress the attacker's own kernel RSTs (real half-open flood)
RUN apt-get update && apt-get install -y --no-install-recommends iptables && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir paho-mqtt==2.1.0 scapy==2.6.1
WORKDIR /app
COPY attacker.py /app/attacker.py
ENV PYTHONUNBUFFERED=1
EXPOSE 9000
CMD ["python", "/app/attacker.py", "serve"]
