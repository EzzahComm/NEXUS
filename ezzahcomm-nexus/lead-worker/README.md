# Staging qualification check

Deploy only as an SSO-protected standalone Vercel preview with this directory as root. Keep REDIS_URL and EC_STAGE_WORKER_TOKEN in the preview environment. Replace STAGE_PUBLISHABLE in the deployment copy with the staging publishable key. Render staging.sql with the SHA256 hex digest of EC_STAGE_WORKER_TOKEN in place of WORKER_DIGEST and apply only to Kitabu Yetu staging.

GET /api/verify runs one synthetic NX749 job through BullMQ and Vercel AI Gateway. The SQL function reads only the designated staging fixture. Only service and structured test signals reach the free model. No customer messages are sent. Check the saved CRM note and task result independently. A repeat request should leave one task and one note. Failed jobs remain cached for one hour. Use a new queue suffix when revising the experiment.

This on-demand check does not start the NEXUS orchestrator. Do not promote it. For ongoing processing use a dedicated worker host, an isolated queue and scoped tenant access. Replace the fixture query and scenario-specific draft checks with reviewed general policies before accepting real enquiries. Remove the staging RPC and preview credential when retiring the check.
