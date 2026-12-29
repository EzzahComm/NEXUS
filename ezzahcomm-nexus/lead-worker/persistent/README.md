# Scheduled EzzahComm staging worker

This deployment uses a durable Supabase queue and a standalone Vercel function. It does not boot the full NEXUS BullMQ orchestrator. No real customer data or outbound delivery is supported.

Deploy this folder as the root of ec-nexus-stage-worker with Vercel OIDC enabled. Use the stable project alias for staging only. Set a dedicated random 32-byte hex WORKER_TOKEN in sensitive environment storage. Replace STAGE_PUBLISHABLE in the deployment copy of api/run.js with the staging publishable key. Never put service keys in this function.

Apply worker.sql once to the Kitabu Yetu staging database after substituting the token's SHA256 hex digest for WORKER_DIGEST and the UTC start timestamp for DEPLOY_DATE. Verify the hostname before applying. The scheduler issues at most one job each minute. Each lease expires after 90 seconds. Three unsuccessful attempts leave the job for inspection. Check ec_bridge.ai_jobs, cron.job_run_details and the corresponding net._http_response status. Never log request bodies or lease identifiers.

Only service slugs and presence flags reach the model. Staff must review CRM notes. No sending or billing path exists. To pause, run select cron.unschedule('ec-nexus-stage'); and allow any leased invocation to finish. Keep the staging intake and admin dashboard independent.

## Redis staging mode

Apply lease.sql with LEASE_DIGEST replaced by the SHA256 hex digest of a new 32-byte random hex token. Store the original token as EC_LEASE_TOKEN and the staging publishable key as STAGE_KEY in a private environment file outside the checkout. From ezzahcomm-nexus run docker compose --env-file /etc/nexus/stage.env -f compose.leads.yml up -d --build. Redis is private, with AOF persistence. The existing scheduler is a fallback. Both dispatch paths acquire the same database lease. The lead process delegates model calls to the staging Vercel function. Stop with the same compose command using down without removing the queue volume.

Use approval-test.sql only with the synthetic nxredis01 staging fixture. All staff and approval changes roll back. For a separate core smoke test, build TypeScript and run REDIS_URL=redis://127.0.0.1:6397 node scripts/redis-smoke.cjs with an isolated disposable Redis. The database is deliberately offline. The core must report degraded health, retry a synthetic failure and exit. Never give the general orchestrator the shared Kitabu Yetu service key. The general runtime requires a separately scoped database endpoint and model credentials before activation.
