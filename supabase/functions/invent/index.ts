// Dinnerboxd "invent" function: asks Claude for new recipes on the server, so the app can be closed.
// Saves the reply in public.jobs and sends a push notification when it's done.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const VAPID_PUBLIC = "BK3qYdw1lDhcR_JCYKEHQwplzRESBBW8GJrhTq4q7y6UhI_b5EDQ9KUwE7g7WmgQx7qEKCgaKETn81mSdPY3M2k";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE")!;
webpush.setVapidDetails("mailto:dinnerboxd@users.noreply.github.com", VAPID_PUBLIC, VAPID_PRIVATE);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });

function errCode(status: number, body: string): string {
  if (status === 401 || status === 403) return "bad_key";
  if (status === 429 || status === 529) return "rate_limited";
  if (/credit/i.test(body)) return "no_credit";
  return "server";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let input: any;
  try { input = await req.json(); } catch { return json({ error: "bad body" }, 400); }
  const { key, model, prompt, subscription, notify } = input ?? {};
  if (!key || !prompt) return json({ error: "missing key or prompt" }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: job, error } = await db.from("jobs").insert({ status: "running" }).select("id").single();
  if (error || !job) return json({ error: "could not create job" }, 500);

  const work = (async () => {
    let status = "done", text = "", err: string | null = null, stop: string | null = null;
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: model || "claude-haiku-5-5", max_tokens: 16000, messages: [{ role: "user", content: prompt }] }),
      });
      const raw = await r.text();
      if (!r.ok) { status = "error"; err = errCode(r.status, raw); }
      else {
        const j = JSON.parse(raw);
        text = (j.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
        stop = j.stop_reason ?? null;
      }
    } catch (_e) { status = "error"; err = "server"; }
    await db.from("jobs").update({ status, text, error: err, stop, finished_at: new Date().toISOString() }).eq("id", job.id);
    if (subscription && notify) {
      try { await webpush.sendNotification(subscription, JSON.stringify(status === "done" ? notify.ok : notify.fail), { TTL: 3600 }); }
      catch (_e) { /* phone unsubscribed or offline */ }
    }
  })();
  // Keep working after replying, so the phone can close the app.
  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(work);
  return json({ id: job.id });
});
