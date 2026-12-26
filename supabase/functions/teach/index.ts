// Receives the Teach form. Saves each sign-up in a private table, then emails the site owner.
// The owner's address lives in the private app_settings table, and the Resend key is a project secret.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SITES = ["https://ksinger2.github.io", "http://localhost:8917"];
const SKILLS = ["carpentry", "woodworking", "electrical", "plumbing", "hvac", "drywall", "painting", "tile", "roofing", "masonry", "welding", "auto", "repair", "landscaping", "tools"];
const LEVELS: Record<string, string> = { hobby: "Skilled hobbyist", pro: "Working pro", licensed: "Licensed pro", retired: "Retired pro" };
const HOW: Record<string, string> = { group: "Teach a workshop", mentor: "Mentor one person", assist: "Help at a build" };
const HOURLY_LIMIT = 30;

const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
const table = () => db.from("teacher_signups");

type Row = { id: string; name: string; email: string; city: string; skills: string[]; level: string; how: string[] };

const line = (v: unknown, max: number) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "";
const picks = (v: unknown, allowed: string[]) => Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : [];

async function notify(row: Row): Promise<boolean> {
  const resend = Deno.env.get("RESEND_API_KEY");
  const { data } = await db.from("app_settings").select("value").eq("key", "notify_email").maybeSingle();
  if (!resend || !data) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json", "Idempotency-Key": `teach-${row.id}` },
    body: JSON.stringify({
      from: "Toolbelt <onboarding@resend.dev>",
      to: [data.value],
      reply_to: row.email,
      subject: `New teacher: ${row.name}`,
      text: `${row.name} wants to teach.\n\nSkills: ${row.skills.join(", ")}\nExperience: ${LEVELS[row.level]}\nWould like to: ${row.how.map((h) => HOW[h]).join(", ")}\nCity: ${row.city}\nEmail: ${row.email}\n\nReply to this email to write back to them.`,
    }),
  });
  if (!r.ok) {
    console.error("Email not sent", r.status, (await r.text()).slice(0, 300));
    return false;
  }
  await table().update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
  return true;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const headers = {
    "Access-Control-Allow-Origin": SITES.includes(origin) ? origin : SITES[0],
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json",
    Vary: "Origin",
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });

  try {
    // Daily check from GitHub: proves storage works, and sends any email that failed earlier.
    if (req.method === "GET") {
      const { data, error } = await table().select("*").is("emailed_at", null).order("created_at").limit(5);
      if (error) throw error;
      for (const row of data) await notify(row);
      return reply(200, { ok: true });
    }
    if (req.method !== "POST" || !SITES.includes(origin)) return reply(403, { error: "Not allowed" });
    const raw = await req.text();
    if (raw.length > 5000) return reply(413, { error: "Too long" });
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(raw) ?? {};
    } catch {
      return reply(400, { error: "Not readable" });
    }
    const uuid = /^[0-9a-f-]{36}$/;
    const own = uuid.test(String(b.id)) && uuid.test(String(b.token)) ? { id: String(b.id), token: String(b.token) } : null;

    if (b.remove) {
      if (!own) return reply(400, { error: "Nothing to remove" });
      const { error } = await table().delete().match(own);
      if (error) throw error;
      return reply(200, { ok: true });
    }
    if (b.website) return reply(200, { ok: true }); // hidden field that only bots fill in

    const row = {
      name: line(b.name, 100), email: line(b.email, 200).toLowerCase(), city: line(b.city, 100),
      skills: picks(b.skills, SKILLS), level: String(b.level), how: picks(b.how, Object.keys(HOW)),
    };
    if (!row.name || !row.city || !row.skills.length || !row.how.length || !Object.hasOwn(LEVELS, row.level) || !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(row.email)) {
      return reply(400, { error: "Please check your answers" });
    }
    if (own) {
      const { data, error } = await table().update({ ...row, updated_at: new Date().toISOString() }).match(own).select("id, token").maybeSingle();
      if (error) throw error;
      if (data) return reply(200, { ok: true, ...data });
    }
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count, error: countError } = await table().select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
    if (countError) throw countError;
    if ((count ?? 0) >= HOURLY_LIMIT) return reply(429, { error: "Too many sign-ups right now" });

    const { data, error } = await table().insert(row).select("*").single();
    if (error) throw error;
    await notify(data).catch((e) => console.error("Email not sent", e));
    return reply(200, { ok: true, id: data.id, token: data.token });
  } catch (e) {
    console.error(e);
    return reply(500, { error: "Something went wrong" });
  }
});
