// A dedicated staging process. Never initialize privileged clients on the shared CRM.
import { Queue, Worker } from "bullmq";
import { EventBus } from "./event-bus";
import { setTimeout as sleep } from "node:timers/promises";

async function start() {
  const { REDIS_URL, EC_LEASE_TOKEN, STAGE_KEY } = process.env;
  if (
    !REDIS_URL ||
    !EC_LEASE_TOKEN ||
    !STAGE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )
    throw Error("Invalid staging configuration");
  const connection = { url: REDIS_URL };
  const bus = new EventBus(REDIS_URL);
  await bus.connect();
  const name = "ec-nexus-stage";
  const queue = new Queue(name, { connection });
  const worker = new Worker(
    name,
    async (job) => {
      if (job.name !== "review" || !/^[-a-f0-9]{36}$/.test(job.data.nonce))
        throw Error("Unexpected lease");
      const r = await fetch(
        "https://ec-nexus-stage-worker.vercel.app/api/run",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(55000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nonce: job.data.nonce }),
        },
      );
      if (!r.ok || !((await r.json()) as { saved: boolean }).saved)
        throw Error("Review failed " + r.status);
      await bus.broadcast("automation", "task_complete", {
        job: job.id,
        delivery: false,
      });
      console.log("CRM draft saved", job.id);
    },
    { connection, concurrency: 1 },
  );
  worker.on("failed", (_, e) =>
    console.error(
      "Review failed, database will retry after lease expiry",
      e.message.slice(0, 40),
    ),
  );
  worker.on("error", () => console.error("Worker unavailable"));
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      stopping = true;
    });
  await worker.waitUntilReady();
  console.log("NEXUS staging lead worker ready");
  while (!stopping) {
    try {
      if (
        (await queue.getActiveCount()) + (await queue.getWaitingCount()) ===
        0
      ) {
        const r = await fetch(
          "https://ujxzdiybbdwzkrddchlg.supabase.co/rest/v1/rpc/ec_redis_lease",
          {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(8000),
            headers: {
              apikey: STAGE_KEY,
              "x-ec-lease": EC_LEASE_TOKEN,
              "Content-Type": "application/json",
            },
            body: "{}",
          },
        );
        if (!r.ok) throw Error("Lease rejected");
        const nonce = await r.json();
        if (nonce)
          await queue.add(
            "review",
            { nonce },
            { removeOnComplete: true, removeOnFail: true },
          );
      }
    } catch {
      console.error("Lease poll failed");
    }
    await sleep(5000);
  }
  await worker.close();
  await queue.close();
  await bus.disconnect();
}
start().catch(() => {
  console.error("Startup or shutdown failed");
  process.exit(1);
});
