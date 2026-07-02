FROM python:3.12-alpine

RUN pip install --no-cache-dir --upgrade pip boto3

WORKDIR /app
COPY workload.py .

ENTRYPOINT ["python", "workload.py"]
