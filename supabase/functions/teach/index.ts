import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { handle, type Mailer, type Store } from "./handler.ts";

const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
const must = <T>({ data, error }: { data: T; error: unknown }) => {
  if (error) throw error;
  return data;
};
let settings: { at: number; all: Record<string, string> } = { at: 0, all: {} };

const store: Store = {
  async setting(k) {
    if (Date.now() - settings.at > 60_000) {
      const rows = must(await db.from("app_settings").select("key, value")) as { key: string; value: string }[];
      settings = { at: Date.now(), all: Object.fromEntries(rows.map((r) => [r.key, r.value])) };
    }
    return settings.all[k] ?? null;
  },
  claimAttempt: async (p_visitor, p_nonce) => must(await db.rpc("claim_attempt", { p_visitor, p_nonce })) as string,
  claimSummary: async () => must(await db.rpc("claim_summary")) as boolean,
  releaseSummary: async () => void must(await db.from("app_settings").delete().eq("key", "last_summary")),
  insert: async (t, row) => must(await db.from(t).insert(row).select("*").single()) as Record<string, unknown>,
  update: async (t, match, row) => must(await db.from(t).update(row).match(match).select("id").maybeSingle()) as Record<string, unknown> | null,
  remove: async (t, match) => void must(await db.from(t).delete().match(match)),
  async unsent(t, limit) {
    const { data, count, error } = await db.from(t).select("*", { count: "exact" }).is("emailed_at", null).order("created_at").limit(limit);
    if (error) throw error;
    return { rows: data, count: count ?? data.length };
  },
  markSent: async (t, ids) => void must(await db.from(t).update({ emailed_at: new Date().toISOString() }).in("id", ids)),
};

const mail: Mailer = async ({ to, subject, text }) => {
  const from = (await store.setting("mail_from")) ?? "Toolbelt <onboarding@resend.dev>";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!r.ok) console.error("Email not sent", r.status, (await r.text()).slice(0, 300));
  return r.ok;
};

Deno.serve((req) => handle(req, store, Deno.env.get("RESEND_API_KEY") ? mail : null, key));
