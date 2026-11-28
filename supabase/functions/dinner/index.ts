// Dinnerboxd "dinner" function: cooking timers that push a notification when done (even with the app closed),
// and a backup of each person's ratings, likes and settings.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const VAPID_PUBLIC = "BK3qYdw1lDhcR_JCYKEHQwplzRESBBW8GJrhTq4q7y6UhI_b5EDQ9KUwE7g7WmgQx7qEKCgaKETn81mSdPY3M2k";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE")!;
webpush.setVapidDetails("mailto:dinnerboxd@users.noreply.github.com", VAPID_PUBLIC, VAPID_PRIVATE);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });
const okCode = (c: unknown) => typeof c === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(c);

async function sendDue(db: any) {
  const { data: due } = await db.from("timers").select("id,label,subscription").lte("due_at", new Date().toISOString()).eq("sent", false).limit(50);
  for (const t of due ?? []) {
    await db.from("timers").update({ sent: true }).eq("id", t.id);
    try { await webpush.sendNotification(t.subscription, JSON.stringify({ title: "Timer done", body: t.label, url: "./", tag: "timer-" + t.id }), { TTL: 600, urgency: "high" }); } catch (_e) { /* phone gone */ }
  }
  await db.from("timers").delete().lt("due_at", new Date(Date.now() - 864e5).toISOString());
  return (due ?? []).length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: any = {};
  try { b = await req.json(); } catch { /* cron sends {} */ }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const a = b.action || "tick";

  if (a === "timer_add") {
    const secs = Number(b.secs);
    if (!b.subscription || !(secs > 0 && secs < 6 * 3600)) return json({ error: "bad timer" }, 400);
    const due = new Date(Date.now() + secs * 1000);
    const { data, error } = await db.from("timers").insert({ due_at: due.toISOString(), label: String(b.label || "Timer").slice(0, 120), subscription: b.subscription }).select("id").single();
    if (error) return json({ error: "could not save" }, 500);
    // Short timers: also wait here, so they don't depend on the once-every-few-seconds check.
    if (secs <= 120) {
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(new Promise((r) => setTimeout(r, secs * 1000)).then(() => sendDue(db)));
    }
    return json({ id: data.id });
  }
  if (a === "timer_cancel") {
    if (typeof b.id !== "string") return json({ error: "bad id" }, 400);
    await db.from("timers").delete().eq("id", b.id);
    return json({ ok: true });
  }
  if (a === "backup_save") {
    if (!okCode(b.code) || typeof b.data !== "object") return json({ error: "bad backup" }, 400);
    const size = JSON.stringify(b.data).length;
    if (size > 2_000_000) return json({ error: "too big" }, 413);
    const { error } = await db.from("backups").upsert({ code: b.code, data: b.data, updated_at: new Date().toISOString() });
    return error ? json({ error: "could not save" }, 500) : json({ ok: true, size });
  }
  if (a === "photo_put") {
    if (!okCode(b.code) || typeof b.id !== "string" || !/^[A-Za-z0-9_-]{4,80}$/.test(b.id) || typeof b.b64 !== "string") return json({ error: "bad photo" }, 400);
    if (b.b64.length > 3_000_000) return json({ error: "too big" }, 413);
    const bytes = Uint8Array.from(atob(b.b64), (c) => c.charCodeAt(0));
    const path = b.code + "/" + b.id + ".jpg";
    const { error } = await db.storage.from("photos").upload(path, bytes, { contentType: "image/jpeg", upsert: true });
    return error ? json({ error: "could not save", detail: error.message }, 500) : json({ path });
  }
  if (a === "backup_load") {
    if (!okCode(b.code)) return json({ error: "bad code" }, 400);
    const { data } = await db.from("backups").select("data,updated_at").eq("code", b.code).maybeSingle();
    return data ? json(data) : json({ error: "not found" }, 404);
  }
  // "tick": called by the database every few seconds; sends any timers that are due.
  return json({ sent: await sendDue(db) });
});
