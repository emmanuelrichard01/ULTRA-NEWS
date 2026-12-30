/**
 * Ultra News — Deterministic Cloudflare Cron Dispatcher
 *
 * GitHub Actions native `schedule:` crons regularly experience 3–8 hour drops
 * under load. Cloudflare Workers Cron Triggers fire deterministically on the
 * exact minute at $0.
 *
 * Schedule (`*\/10 * * * *`):
 *   - Every 10 minutes: checks `/api/v1/health` and dispatches `ingest.yml`
 *     (fast wire fetch + fixed-round-trip batch clustering). If
 *     `pending_clustering > 600`, passes `skip_ingest=true` and extended
 *     `cluster_seconds=600` to drain the backlog cleanly.
 *   - At minute :00 of every hour: dispatches `pipeline.yml` (editorial
 *     synthesis, neural broadcast briefing audio, story audio, watchlist alerts,
 *     and daily 03 UTC retention).
 *
 * Requires Cloudflare Worker secret `GITHUB_DISPATCH_TOKEN` (fine-grained PAT
 * with `Actions: Read and write` scoped to `emmanuelrichard01/ULTRA-NEWS`).
 */

const STATE_KEY = "cron-state/dispatcher.json";

function jsonResp(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function dispatchWorkflow(env, workflowFile, inputs = {}) {
  const token = (env.GITHUB_DISPATCH_TOKEN || "").trim();
  const repo = env.GITHUB_REPO || "emmanuelrichard01/ULTRA-NEWS";
  const ref = env.GITHUB_REF || "main";
  if (!token) {
    return { ok: false, status: 0, skipped: true, reason: "GITHUB_DISPATCH_TOKEN not configured" };
  }

  const endpoint = `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "UltraNewsCronDispatcher/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref, inputs }),
  });

  const ok = resp.status === 204 || (resp.status >= 200 && resp.status < 300);
  const detail = ok ? "" : (await resp.text()).slice(0, 240);
  return { ok, status: resp.status, skipped: false, detail };
}

export async function readHealth(env, fetchImpl = fetch) {
  const url = env.HEALTH_URL || "https://ultra-news-emc.koyeb.app/api/v1/health";
  try {
    const resp = await fetchImpl(url, {
      headers: { Accept: "application/json", "User-Agent": "UltraNewsCronDispatcher/1.0" },
    });
    // `/api/v1/health` returns HTTP 503 when degraded (e.g. pending_clustering > 0)
    // alongside the full JSON telemetry body needed to switch to drain mode.
    if (!resp.ok && resp.status !== 503) {
      return { reachable: false, status: resp.status };
    }
    const data = await resp.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { reachable: false, status: resp.status };
    }
    return {
      reachable: true,
      status: resp.status,
      health: data.status,
      pending_clustering: Number(data.pending_clustering || 0),
      sources_failing: Number(data.sources_failing || 0),
    };
  } catch (err) {
    return { reachable: false, error: String(err).slice(0, 160) };
  }
}

export function chooseDispatchPlan(scheduledTimeMs, health) {
  const dt = new Date(scheduledTimeMs);
  const minute = dt.getUTCMinutes();
  const pending = Number(health?.pending_clustering || 0);

  // At minute :00, run the full hourly editorial workflow (synthesis + audio + alerts).
  if (minute < 10) {
    return {
      kind: "editorial",
      workflowKey: "EDITORIAL_WORKFLOW",
      defaultFile: "pipeline.yml",
      inputs: {},
    };
  }

  // Otherwise run fast ingest + batch cluster; switch to pure drain mode if a
  // large backlog ever accumulates.
  if (pending > 600) {
    return {
      kind: "backlog_drain",
      workflowKey: "INGEST_WORKFLOW",
      defaultFile: "ingest.yml",
      inputs: { skip_ingest: "true", cluster_seconds: "600" },
    };
  }

  return {
    kind: "fast_ingest",
    workflowKey: "INGEST_WORKFLOW",
    defaultFile: "ingest.yml",
    inputs: { skip_ingest: "false", cluster_seconds: "360" },
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/health") {
      let lastState = null;
      if (env.STATE_BUCKET) {
        const obj = await env.STATE_BUCKET.get(STATE_KEY);
        if (obj) {
          try {
            lastState = await obj.json();
          } catch {
            lastState = null;
          }
        }
      }
      return jsonResp({
        status: "ok",
        service: "ultra-news-cron",
        armed: Boolean((env.GITHUB_DISPATCH_TOKEN || "").trim()),
        repo: env.GITHUB_REPO || "emmanuelrichard01/ULTRA-NEWS",
        last_dispatch: lastState,
      });
    }
    return jsonResp({ error: "not_found" }, 404);
  },

  async scheduled(controller, env, ctx) {
    const nowMs = controller.scheduledTime || Date.now();
    ctx.waitUntil(
      (async () => {
        const health = await readHealth(env);
        const plan = chooseDispatchPlan(nowMs, health);
        const workflowFile = env[plan.workflowKey] || plan.defaultFile;
        const result = await dispatchWorkflow(env, workflowFile, plan.inputs);
        const record = {
          dispatched_at: new Date(nowMs).toISOString(),
          kind: plan.kind,
          workflow: workflowFile,
          inputs: plan.inputs,
          health,
          result,
        };
        console.log(JSON.stringify({ event: "cron_dispatch", ...record }));
        if (env.STATE_BUCKET) {
          await env.STATE_BUCKET.put(STATE_KEY, JSON.stringify(record), {
            httpMetadata: { contentType: "application/json; charset=utf-8" },
          });
        }
      })()
    );
  },
};
