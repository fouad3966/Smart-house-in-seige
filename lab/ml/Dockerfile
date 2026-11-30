FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends tcpdump libpcap0.8 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir scapy==2.6.1 scikit-learn==1.5.2 numpy==2.1.3
WORKDIR /app
COPY detector.py /app/detector.py
ENV PYTHONUNBUFFERED=1
CMD ["python", "/app/detector.py"]
