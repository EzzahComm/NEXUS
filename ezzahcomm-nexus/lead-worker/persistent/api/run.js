// Only structured staging signals are sent to the model.
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const nonce = req.body?.nonce;
  if (
    req.method !== "POST" ||
    typeof nonce !== "string" ||
    !/^[0-9a-f-]{36}$/.test(nonce)
  )
    return res.status(403).end();
  async function rpc(answer = null) {
    const r = await fetch(
      "https://ujxzdiybbdwzkrddchlg.supabase.co/rest/v1/rpc/ec_worker_tick",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(7000),
        headers: {
          apikey: "STAGE_PUBLISHABLE",
          "Content-Type": "application/json",
          "x-ec-worker": process.env.WORKER_TOKEN,
        },
        body: JSON.stringify({ nonce, answer }),
      },
    );
    if (!r.ok) throw Error("rpc" + r.status);
    return r.json();
  }
  try {
    const signals = await rpc();
    if (!signals) return res.status(403).end();
    const token =
      process.env.VERCEL_OIDC_TOKEN || req.headers["x-vercel-oidc-token"];
    if (!token) throw Error("identity");
    const r = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        model: "nvidia/nemotron-3.5-lightning-free",
        max_tokens: 3500,
        reasoning_effort: "none",
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Return only JSON with priority (high, medium or low) and draft (one brief follow-up question about missing scope for this service). True flags are already known. Only for web shops ask about catalogue size. For SMS focus on message volumes. No URLs, prices, commitments or contact details.",
          },
          { role: "user", content: JSON.stringify(signals) },
        ],
      }),
    });
    if (!r.ok) throw Error("model" + r.status);
    let { priority, draft } = JSON.parse(
      (await r.json()).choices[0].message.content,
    );
    if (
      !["high", "medium", "low"].includes(priority) ||
      typeof draft !== "string" ||
      !/^([^?<>@]{14,399})\?$/.test(draft) ||
      /https?:|www\./i.test(draft)
    )
      throw Error("invalid");
    // Keep the AI classification but constrain the catalogue question for shops.
    if (signals.service === "sms") {
      draft = "What monthly SMS volume and sender ID should we plan for?";
    } else if (signals.shop && signals.service === "web") {
      draft = "How many products should the shop catalogue include at launch?";
    } else if (signals.page_count_known && /pages?/i.test(draft)) {
      throw Error("invalid");
    }
    await rpc({ priority, draft });
    res.json({ saved: true });
  } catch (e) {
    const error = /^(rpc\d+|model\d+|invalid|identity)$/.test(e.message)
      ? e.message
      : "processing";
    res.status(503).json({ error });
  }
};
