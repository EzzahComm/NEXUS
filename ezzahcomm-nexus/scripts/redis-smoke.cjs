// Run only against an isolated, disposable Redis instance.
const assert = require("node:assert/strict");
assert.equal(process.env.REDIS_URL, "redis://127.0.0.1:6397");
Object.assign(process.env, {
  SUPABASE_URL: "http://127.0.0.1:9999",
  SUPABASE_SERVICE_ROLE_KEY: "offline-test",
  ANTHROPIC_API_KEY: "offline-test",
});
const n = require("../dist/runtime/orchestrator").getOrchestrator();
(async () => {
  await n.boot("interactive");
  try {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const state = await n.healthCheck();
    assert.equal(state.status, "degraded");
    assert.equal(state.checks.redis, true);
    assert.equal(state.checks.database, false);
    let attempts = 0;
    n.routeTask = async () => {
      attempts++;
      throw Error("Synthetic failure");
    };
    const j = await n.taskQueue.add(
      "smoke",
      { id: "smoke", type: "automation" },
      { attempts: 2 },
    );
    for (let i = 0; i < 40 && (await j.getState()) !== "failed"; i++)
      await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(await j.getState(), "failed");
    assert.equal(attempts, 2);
    await j.remove();
    console.log("PASS readiness and failed-job retries");
  } finally {
    await n.shutdown();
  }
})();
