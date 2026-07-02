# sandbox-runtime-phase1

## Environment gotchas (learned from session audit)
- **Path contains a space** (`aws runtime`) — always quote paths.
- AWS: use profile **dustin-sandbox-submitter** for all Batch/CloudWatch calls (default profile dustin.simple has no Batch permissions). AWS_PROFILE is set via .claude/settings.json.
- When a Batch smoke job fails, check CloudWatch log-group existence and job **network configuration** (ResourceInitializationError) before iterating on job-definition parameters.
- Fargate resourceRequirements are string-typed (e.g. VCPU "0.25" only valid with matching MEMORY values).
- Use `/sandbox-status` skill to re-establish state (creds, queue, last job, logs).
- Never paste credentials in chat — put them in an env file and reference the path.
