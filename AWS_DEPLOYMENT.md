# Hosting Cliff Security Management on AWS (Secure Database Guide)

This application runs a single unified Node.js 22 (`express` + `ws` + `node:sqlite`) server with built-in WebSocket support (`/ws/chat`), health checks (`/api/health`), and configurable persistent database storage (`DATA_DIR` / `SQLITE_PATH`).

---

## Option 1: Recommended Fast & Secure Setup (AWS ECS Fargate or EC2 + KMS-Encrypted Storage)

Because the application stores all users, payroll, documents, and chat logs in a single ACID SQLite file (`cliff_security.sqlite`), you can host it securely on AWS with **zero code changes** using **AWS KMS encryption at rest** and **AWS ACM TLS in transit**:

### 1. Network & HTTPS (Application Load Balancer)
- Place the app container/instance in a **private VPC subnet** (no direct public IP on port `3000`).
- Put an **AWS Application Load Balancer (ALB)** in front of it:
  - Listener: **HTTPS (443)** with an **AWS Certificate Manager (ACM)** TLS certificate.
  - Target Group: HTTP port `3000`, Health Check path `/api/health` (expects HTTP `200`).
  - WebSockets (`/ws/chat`) work natively through AWS ALB (set idle timeout to `300s`).
  - Security Group on ECS/EC2: allow port `3000` **only** from the ALB Security Group.

### 2. Encrypted Persistent Database Volume
- **On AWS EC2 (Docker or systemd):**
  - Attach an **Amazon EBS (`gp3`) volume** with **EBS Encryption enabled (AWS KMS key)** and mount it to `/mnt/cliff-data`.
  - Set `DATA_DIR=/mnt/cliff-data` (or bind-mount `/mnt/cliff-data:/app/data` into the Docker container).
- **On AWS ECS Fargate:**
  - Create an **Amazon EFS** filesystem with **Encryption at rest (AWS KMS)** and **Encryption in transit (TLS)** enabled.
  - Mount the EFS access point at `/app/data` inside the task definition (`DATA_DIR=/app/data`).
  - Run `desiredCount: 1` (single writer task) so SQLite WAL locking stays consistent.

### 3. Secrets Management (Never Put Secrets in `.env` Files in Git)
Store sensitive runtime variables in **AWS Secrets Manager** or **AWS Systems Manager Parameter Store (SecureString)** and inject them as container environment variables:
- `GEMINI_API_KEY` — Gemini API key for Cliff AI Assistant
- `ADMIN_BOOTSTRAP_PASSCODE` — Optional initial MD/CEO bootstrap passcode (or claim via first-run UI)
- `APP_URL` — Public HTTPS URL (e.g., `https://ops.cliffsecurity.co.zw`)
- `DATA_DIR` — `/app/data`

### 4. Automated Encrypted Backups
- **EBS / EFS Snapshots:** Enable **AWS Backup** with daily snapshots and a 30–90 day retention policy encrypted with your KMS key.
- **S3 Off-site SQLite Backup:** Run a cron / EventBridge task using `sqlite3` `.backup` (safe online hot backup while WAL is active) and upload to a **versioned, KMS-encrypted private S3 bucket** (`aws s3 cp --sse aws:kms`).

---

## Option 2: Building & Running the Container on AWS

```bash
# Build production image locally or in AWS CodeBuild
docker build -t cliff-security-app .

# Run locally with persistent volume & env vars
docker run -d \
  --name cliff-security \
  -p 3000:3000 \
  -v cliff_data:/app/data \
  -e APP_URL="https://ops.cliffsecurity.co.zw" \
  -e GEMINI_API_KEY="your-secret-key" \
  cliff-security-app
```

Verify health:
```bash
curl -f http://localhost:3000/api/health
# {"ok":true,"status":"healthy"}
```

---

## Note on Amazon RDS for PostgreSQL (Multi-Server Scaling)

If you later need multiple concurrent app containers behind an auto-scaling group sharing a single database (instead of single-instance ECS/EC2 + KMS-encrypted EBS/EFS), migrate the synchronous `node:sqlite` queries in `server.ts` to an async `pg` connection pool connected to **Amazon RDS for PostgreSQL** in a private subnet with `sslmode=verify-full` and KMS encryption enabled.
