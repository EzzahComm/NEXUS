const { Queue, Worker } = require("bullmq");
const Redis = require("ioredis");
const OpenAI = require("openai");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (process.env.VERCEL_ENV !== "preview") return res.status(403).end();
  const report = {
    redis: "unavailable",
    ai: "unavailable",
    queue: "unverified",
  };
  let redis, queue, worker, connection;
  try {
    if (!process.env.REDIS_URL) throw Error();
    redis = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 4000,
      retryStrategy: () => null,
      lazyConnect: true,
    });
    redis.on("error", () => {});
    await redis.connect();
    report.redis = await redis.ping();
  } catch {
    report.redis = "connection_failed";
  }
  const rpc = async (answer = null) => {
    const response = await fetch(
      "https://ujxzdiybbdwzkrddchlg.supabase.co/rest/v1/rpc/ec_stage_qualification",
      {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          apikey: "STAGE_PUBLISHABLE",
          "x-ec-worker": process.env.EC_STAGE_WORKER_TOKEN,
        },
        body: JSON.stringify({ answer }),
      },
    );
    if (!response.ok) {
      report.rpc = response.status;
      throw Error("RPC failed");
    }
    return response.json();
  };
  const qualify = async () => {
    try {
      report.phase = "read";
      const lead = await rpc();
      if (lead.saved) return lead;
      const token =
        req.headers["x-vercel-oidc-token"] || process.env.VERCEL_OIDC_TOKEN;
      if (!token) throw Error("missing");
      const model = new OpenAI({
        apiKey: token,
        baseURL: "https://ai-gateway.vercel.sh/v1",
        maxRetries: 0,
        timeout: 18000,
      });
      report.phase = "invoke";
      const { id, ...signals } = lead;
      const result = await model.chat.completions.create({
        model: "nvidia/nemotron-3.5-lightning-free",
        messages: [
          {
            role: "system",
            content:
              "Return only JSON with priority (high, medium or low), missing (array) and draft (one short follow-up question asking how many products are in the catalogue. Do not ask about pages). No promises, quotes or outreach. True means the customer specified the attribute.",
          },
          { role: "user", content: JSON.stringify(signals) },
        ],
        max_tokens: 3500,
        response_format: { type: "json_object" },
        reasoning_effort: "none",
      });
      const raw = result.choices[0].message.content.trim();
      report.phase = "parse";
      report.length = raw.length;
      report.finish = result.choices[0].finish_reason;
      const data = JSON.parse(
        raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1),
      );
      report.phase = "validate";
      if (
        !["high", "medium", "low"].includes(data.priority) ||
        !Array.isArray(data.missing) ||
        !/(product|item|sku)/i.test(data.draft) ||
        /page/i.test(data.draft) ||
        !data.draft?.includes("?")
      )
        throw Error();
      report.phase = "save";
      await rpc({ id, priority: data.priority, draft: data.draft });
      report.ai = "verified";
      report.draft = data;
      return data;
    } catch (e) {
      report.ai = e.status || e.name;
      report.reason = String(e.message).match(
        /credit balance|billing|authentication|timeout|invalid x-api-key|missing|invalid_request_error|model_not_found|rate limit|not found|not supported/i,
      )?.[0];
      throw Error("Qualification failed");
    }
  };
  try {
    if (report.redis !== "PONG") return;
    const name = "nx-staging-qualification-749";
    queue = new Queue(name, { connection: redis });
    const job = await queue.add(
      "qualify",
      { synthetic: true },
      {
        jobId: "nx749",
        removeOnComplete: { age: 86400 },
        removeOnFail: { age: 3600 },
      },
    );
    connection = redis.duplicate({ maxRetriesPerRequest: null });
    worker = new Worker(
      name,
      async (j) => {
        if (j.id !== "nx749") throw Error("Unexpected fixture");
        return qualify();
      },
      { connection },
    );
    worker.on("error", () => {});
    for (let i = 0; i < 45; i++) {
      const current = await queue.getJob(job.id);
      report.queue = await current.getState();
      if (report.queue === "completed") {
        report.draft = current.returnvalue;
        report.ai = "verified";
        break;
      }
      if (report.queue === "failed") break;
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch {
    report.queue = "failed";
  } finally {
    await worker?.close(true).catch(() => {});
    await queue?.close().catch(() => {});
    connection?.disconnect();
    redis?.disconnect();
    res.json(report);
  }
};
