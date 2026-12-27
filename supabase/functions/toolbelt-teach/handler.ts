// All of the site's forms: teachers, organizations, messages and feedback.
// Everything is saved in private tables and sent to the owner in one summary a day.
// Bots are slowed by a small puzzle the browser solves, and each visitor gets 10 tries an hour.

export type Store = {
  setting(key: string): Promise<string | null>;
  claimAttempt(visitor: string, nonce: string): Promise<string>;
  claimSummary(): Promise<boolean>;
  releaseSummary(): Promise<void>;
  tidy(): Promise<void>;
  insert(table: string, row: Record<string, unknown>): Promise<Record<string, unknown>>;
  update(table: string, match: Record<string, string>, row: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  remove(table: string, match: Record<string, string>): Promise<void>;
  unsent(table: string, limit: number): Promise<{ rows: Record<string, unknown>[]; count: number }>;
  markSent(table: string, ids: string[]): Promise<void>;
};
export type Mailer = ((mail: { to: string; subject: string; text: string }) => Promise<boolean>) | null;

const SKILLS = ["carpentry", "woodworking", "electrical", "plumbing", "hvac", "drywall", "painting", "tile", "roofing", "masonry", "welding", "auto", "repair", "landscaping", "tools"];
const LEVELS: Record<string, string> = { hobby: "Skilled hobbyist", pro: "Working pro", licensed: "Licensed pro", retired: "Retired pro" };
const HOW: Record<string, string> = { group: "Teach a workshop", mentor: "Mentor one person", assist: "Help at a build" };
const ASKS: Record<string, string> = { bug: "Bug", idea: "Idea", location: "New location", skill: "New skill" };
const BITS = 14; // puzzle size: well under a second on a phone
const PUZZLE_LIFE = 15 * 60_000;
const SHOWN = 40; // entries of each kind listed in one summary

const line = (v: unknown, max: number) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "";
const picks = (v: unknown, allowed: string[]) => Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : [];
const isEmail = (v: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(v);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (s: string) => new TextEncoder().encode(s);

async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, bytes(text)));
}

export async function solved(puzzle: string, answer: string, bits = BITS) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(`${puzzle}:${answer}`)));
  return ((h[0] << 16) | (h[1] << 8) | h[2]) >>> (24 - bits) === 0;
}

async function checkPuzzle(secret: string, puzzle: string, answer: string, now: number) {
  const [id, at, mac] = puzzle.split(".");
  if (!id || !mac || !(now - Number(at) >= 0 && now - Number(at) < PUZZLE_LIFE)) return false;
  return mac === await sign(secret, `${id}.${at}`) && await solved(puzzle, answer);
}

/** Turn a form into a clean row, or null when something required is missing. */
export function readForm(kind: string, b: Record<string, unknown>): { table: string; row: Record<string, unknown> } | null {
  const email = line(b.email, 200).toLowerCase();
  if (Object.hasOwn(ASKS, kind)) { // email is optional here
    const body = line(b.body, 1000);
    if (!body || (email && !isEmail(email))) return null;
    return { table: "feedback", row: { kind, body, email: email || null, device: kind === "bug" ? line(b.device, 300) || null : null } };
  }
  if (!isEmail(email)) return null;
  const name = line(b.name, 100), city = line(b.city, 100), skills = picks(b.skills, SKILLS);
  if (kind === "teacher") {
    const how = picks(b.how, Object.keys(HOW)), level = String(b.level), other = line(b.other, 100);
    if (!name || !city || !(skills.length || other) || !how.length || !Object.hasOwn(LEVELS, level)) return null;
    return { table: "teacher_signups", row: { name, email, city, skills, other_skill: other || null, level, how } };
  }
  if (kind === "org") {
    const org = line(b.org, 150), about = line(b.about, 1000), site = line(b.site, 300);
    if (!org || !name || !city || !about) return null;
    return { table: "organizations", row: { org, name, email, city, skills, about, website: /^https?:\/\/\S+$/i.test(site) ? site : site && /^[\w.-]+\.\w+\S*$/.test(site) ? `https://${site}` : null } };
  }
  if (kind === "message") {
    const body = line(b.body, 1000);
    return body ? { table: "messages", row: { email, body } } : null;
  }
  return null;
}

async function summary(store: Store, mail: Mailer) {
  const to = await store.setting("notify_email");
  if (!mail || !to) return "email not set up";
  const kinds = [
    ["teacher_signups", "teacher", "teachers", (r: any) => `${r.name}, ${r.city}\n  Skills: ${[...r.skills, ...(r.other_skill ? [`${r.other_skill} (not on the site yet)`] : [])].join(", ")}\n  ${LEVELS[r.level]}. ${r.how.map((h: string) => HOW[h]).join(", ")}\n  ${r.email}`],
    ["organizations", "organization", "organizations", (r: any) => `${r.org}, ${r.city}\n  ${r.about}\n  ${r.website ?? "No website given"}\n  ${r.name}, ${r.email}`],
    ["messages", "message", "messages", (r: any) => `From ${r.email}\n  ${r.body}`],
    ["feedback", "bug report or request", "bug reports and requests", (r: any) => `${ASKS[r.kind]}: ${r.body}\n  ${r.email ?? "No email given"}${r.device ? `\n  ${r.device}` : ""}`],
  ] as const;
  const found = await Promise.all(kinds.map(async ([table, one, many, show]) => ({ table, one, many, show, ...await store.unsent(table, SHOWN) })));
  const some = found.filter((f) => f.count);
  if (!some.length) return "nothing new";
  if (!await store.claimSummary()) return "already sent today";
  const title = some.map((f) => `${f.count} new ${f.count === 1 ? f.one : f.many}`).join(", ");
  const text = some.map((f) => `${f.many.toUpperCase()} (${f.count})\n\n${f.rows.map(f.show).join("\n\n")}${f.count > f.rows.length ? `\n\n…and ${f.count - f.rows.length} more, coming in the next summary.` : ""}`).join("\n\n\n");
  const ok = await mail({ to, subject: `Toolbelt: ${title}`, text: `${text}\n\n\nTo approve or decline, open your Supabase project and change the status column.` }).catch(() => false);
  if (!ok) {
    await store.releaseSummary();
    return "email failed";
  }
  for (const f of some) await store.markSent(f.table, f.rows.map((r) => String(r.id)));
  return "sent";
}

export async function handle(req: Request, store: Store, mail: Mailer, secret: string, now = Date.now()): Promise<Response> {
  const url = new URL(req.url), origin = req.headers.get("origin") ?? "";
  const headers: Record<string, string> = { "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Origin" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  try {
    const known = !!origin && ((await store.setting("sites")) ?? "").split(",").includes(origin);
    if (known) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Headers"] = "content-type";
      headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      headers["Access-Control-Max-Age"] = "86400";
    }
    if (req.method === "OPTIONS") return new Response(null, { status: known ? 204 : 403, headers });
    if (req.method === "GET") {
      if (url.searchParams.has("puzzle")) {
        const base = `${crypto.randomUUID()}.${now}`;
        return reply(200, { puzzle: `${base}.${await sign(secret, base)}`, bits: BITS });
      }
      await store.tidy(); // the daily run calls this: old spam codes go, then the summary is sent
      return reply(200, { ok: true, summary: await summary(store, mail) });
    }
    if (req.method !== "POST" || !known) return reply(403, { error: "Not allowed" });
    const raw = await req.text();
    if (raw.length > 8000) return reply(413, { error: "Too long" });
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(raw);
      if (!b || typeof b !== "object") throw 0;
    } catch {
      return reply(400, { error: "Not readable" });
    }
    const uuid = /^[0-9a-f-]{36}$/;
    const own = uuid.test(String(b.id)) && uuid.test(String(b.token)) ? { id: String(b.id), token: String(b.token) } : null;
    if (b.remove) {
      if (!own) return reply(400, { error: "Nothing to remove" });
      await store.remove("teacher_signups", own);
      return reply(200, { ok: true });
    }
    if (b.website) return reply(200, { ok: true }); // a hidden field that only bots fill in
    const form = readForm(String(b.kind), b);
    if (!form) return reply(400, { error: "Please check your answers" });
    if (!await checkPuzzle(secret, String(b.puzzle), String(b.answer), now)) return reply(403, { error: "Please try again" });

    const address = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
    const visitor = await sign(secret, `${address}|${new Date(now).toISOString().slice(0, 10)}`);
    const turn = await store.claimAttempt(visitor, String(b.puzzle).split(".")[0]);
    if (turn === "used") return reply(403, { error: "Please try again" });
    if (turn !== "ok") return reply(429, { error: "Too many tries" });

    if (own && form.table === "teacher_signups") {
      const same = await store.update(form.table, own, { ...form.row, updated_at: new Date(now).toISOString(), status: "new" });
      if (same) return reply(200, { ok: true, ...own });
    }
    const saved = await store.insert(form.table, form.row);
    return reply(200, { ok: true, id: saved.id, token: saved.token });
  } catch (e) {
    console.error(e);
    return reply(500, { error: "Something went wrong" });
  }
}
