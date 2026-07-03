#!/usr/bin/env python3
"""
Sandbox workload entry point.

Reads sandbox-injected env vars, does work, writes a result artifact,
and exits 0 on success.
"""
import json
import os
import sys
import time

def main() -> int:
    workload_id    = os.environ.get("SANDBOX_WORKLOAD_ID", "unknown")
    artifact_bucket = os.environ.get("SANDBOX_ARTIFACT_BUCKET", "")
    project        = os.environ.get("SANDBOX_PROJECT_ID", "unknown")
    image          = os.environ.get("SANDBOX_IMAGE_URI", "unknown")

    print(f"[workload] id={workload_id}")
    print(f"[workload] project={project}")
    print(f"[workload] image={image}")
    print(f"[workload] artifact_bucket={artifact_bucket or '(none)'}")
    print("[workload] starting...")

    # Simulate work
    for i in range(1, 4):
        print(f"[workload] step {i}/3")
        time.sleep(1)

    result = {
        "workload_id": workload_id,
        "project": project,
        "status": "succeeded",
        "steps_completed": 3,
    }

    os.makedirs("/output", exist_ok=True)
    result_path = "/output/result.json"
    with open(result_path, "w") as f:
        json.dump(result, f, indent=2)
    print(f"[workload] result written to {result_path}")

    # Upload to S3 if bucket is set
    if artifact_bucket:
        try:
            import boto3  # type: ignore
            s3 = boto3.client("s3")
            key = f"workloads/{workload_id}/result.json"
            s3.upload_file(result_path, artifact_bucket, key)
            print(f"[workload] uploaded to s3://{artifact_bucket}/{key}")
        except Exception as e:
            print(f"[workload] WARNING: S3 upload failed — {e}", file=sys.stderr)

    print("[workload] done")
    return 0

if __name__ == "__main__":
    sys.exit(main())
