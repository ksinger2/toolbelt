// Run with: node --test tests/forms.test.mjs   (Node 22.18 or newer)
import assert from "node:assert/strict";
import { test } from "node:test";
import { handle, solved } from "../supabase/functions/toolbelt-teach/handler.ts";

const SITE = "https://site.test", KEY = "secret";
function fake() {
  const rows = { teacher_signups: [], organizations: [], messages: [], feedback: [] }, tries = [], state = { sent: false };
  return { rows, state, store: {
    setting: async (k) => ({ sites: SITE, notify_email: "owner@site.test" })[k] ?? null,
    claimAttempt: async (v, n) => tries.some((t) => t[1] === n) ? "used" : tries.filter((t) => t[0] === v).length >= 10 ? "slow" : (tries.push([v, n]), "ok"),
    claimSummary: async () => state.sent ? false : (state.sent = true),
    releaseSummary: async () => { state.sent = false; },
    tidy: async () => { state.tidied = true; },
    insert: async (t, r) => { const x = { id: crypto.randomUUID(), token: crypto.randomUUID(), ...r }; rows[t].push(x); return x; },
    update: async (t, m, r) => { const x = rows[t].find((x) => x.id === m.id && x.token === m.token); return x ? Object.assign(x, r) : null; },
    remove: async (t, m) => { rows[t] = rows[t].filter((x) => x.id !== m.id || x.token !== m.token); },
    unsent: async (t, n) => { const a = rows[t].filter((x) => !x.emailed); return { rows: a.slice(0, n), count: a.length }; },
    markSent: async (t, ids) => rows[t].forEach((x) => { if (ids.includes(x.id)) x.emailed = true; }),
  } };
}
const call = async (f, body, { origin = SITE, ip = "1.1.1.1", mail = null, query = "", method = body ? "POST" : "GET", now } = {}) => {
  const r = await handle(new Request("https://fn.test/teach" + query, { method, headers: { origin, "cf-connecting-ip": ip }, body: body && (typeof body === "string" ? body : JSON.stringify(body)) }), f.store, mail, KEY, now);
  return { status: r.status, cors: r.headers.get("access-control-allow-origin"), ...await r.json().catch(() => ({})) };
};
async function puzzle(f) {
  const { puzzle } = await call(f, null, { query: "?puzzle" });
  let answer = 0;
  while (!await solved(puzzle, String(answer))) answer++;
  return { puzzle, answer: String(answer) };
}
const teacher = { kind: "teacher", name: "Ann", email: "Ann@Example.com", city: "Oakland", skills: ["tile", "nope"], level: "pro", how: ["group"] };
const send = async (f, body, o) => call(f, { ...body, ...await puzzle(f) }, o);

test("saves a teacher, then edits and removes with the private token", async () => {
  const f = fake(), r = await send(f, teacher);
  assert.equal(r.status, 200);
  assert.deepEqual([f.rows.teacher_signups[0].email, f.rows.teacher_signups[0].skills], ["ann@example.com", ["tile"]]);
  await send(f, { ...teacher, city: "Berkeley", id: r.id, token: r.token });
  assert.deepEqual(f.rows.teacher_signups.map((x) => x.city), ["Berkeley"]);
  await call(f, { remove: true, id: r.id, token: crypto.randomUUID() });
  assert.equal(f.rows.teacher_signups.length, 1);
  await call(f, { remove: true, id: r.id, token: r.token });
  assert.equal(f.rows.teacher_signups.length, 0);
});
test("saves organizations and messages", async () => {
  const f = fake();
  assert.equal((await send(f, { kind: "org", org: "Shop", name: "Bo", email: "b@x.co", city: "Napa", about: "Classes", site: "shop.org" })).status, 200);
  assert.equal(f.rows.organizations[0].website, "https://shop.org");
  await send(f, { kind: "org", org: "Shop", name: "Bo", email: "b@x.co", city: "Napa", about: "Classes", site: "javascript:alert(1)" });
  assert.equal(f.rows.organizations[1].website, null);
  assert.equal((await send(f, { kind: "message", email: "b@x.co", body: "Hi" })).status, 200);
});
test("saves bugs and ideas, with or without an email", async () => {
  const f = fake(), sent = [];
  assert.equal((await send(f, { kind: "bug", body: "Map is blank", device: "Phone" })).status, 200);
  assert.equal((await send(f, { kind: "idea", body: "Add sewing", email: "B@x.co", device: "Phone" })).status, 200);
  assert.deepEqual(f.rows.feedback.map((r) => [r.kind, r.body, r.email, r.device]), [["bug", "Map is blank", null, "Phone"], ["idea", "Add sewing", "b@x.co", null]]);
  for (const bad of [{ kind: "bug", body: " " }, { kind: "idea", body: "Hi", email: "nope" }]) assert.equal((await send(f, bad)).status, 400);
  await call(f, null, { mail: async (m) => (sent.push(m), true) });
  assert.equal(sent[0].subject, "Toolbelt: 2 new bug reports and requests");
  assert.match(sent[0].text, /Bug: Map is blank\n  No email given\n  Phone/);
});
test("takes location and skill requests, and a teacher's own skill", async () => {
  const f = fake(), sent = [];
  for (const [kind, body] of [["location", "Sacramento"], ["skill", "Upholstery"]]) assert.equal((await send(f, { kind, body })).status, 200);
  assert.equal((await send(f, { ...teacher, skills: [], other: " Upholstery " })).status, 200);
  assert.deepEqual([f.rows.teacher_signups[0].skills, f.rows.teacher_signups[0].other_skill], [[], "Upholstery"]);
  assert.equal((await send(f, { ...teacher, skills: [], other: " " })).status, 400);
  await call(f, null, { mail: async (m) => (sent.push(m), true) });
  for (const t of [/New location: Sacramento/, /New skill: Upholstery/, /Skills: Upholstery \(not on the site yet\)/]) assert.match(sent[0].text, t);
});
test("refuses missing, reused, forged and old puzzles", async () => {
  const f = fake(), p = await puzzle(f);
  assert.equal((await call(f, teacher)).status, 403);
  assert.equal((await call(f, { ...teacher, ...p })).status, 200);
  assert.equal((await call(f, { ...teacher, ...p })).status, 403);
  const q = await puzzle(f), [id, at] = q.puzzle.split(".");
  assert.equal((await call(f, { ...teacher, puzzle: `${id}.${at}.bad`, answer: q.answer })).status, 403);
  assert.equal((await call(f, { ...teacher, ...q }, { now: Date.now() + 3600_000 })).status, 403);
});
test("limits one visitor without blocking others", async () => {
  const f = fake();
  for (let i = 0; i < 10; i++) assert.equal((await send(f, teacher)).status, 200);
  assert.equal((await send(f, teacher)).status, 429);
  assert.equal((await send(f, teacher, { ip: "2.2.2.2" })).status, 200);
});
test("refuses other sites, bad answers and junk; ignores bots", async () => {
  const f = fake();
  const other = await call(f, teacher, { origin: "https://evil.test" });
  assert.deepEqual([other.status, other.cors], [403, null]);
  for (const bad of [{ ...teacher, email: "nope" }, { ...teacher, level: "toString" }, { ...teacher, kind: "x" }, "{oops", "null"]) assert.equal((await call(f, bad)).status, 400);
  await send(f, { ...teacher, website: "spam" });
  assert.equal(f.rows.teacher_signups.length, 0);
});
test("one summary a day, retried if the email fails", async () => {
  const f = fake(), sent = [];
  for (let i = 0; i < 45; i++) await f.store.insert("teacher_signups", { ...teacher, skills: ["tile"] });
  assert.equal((await call(f, null)).summary, "email not set up");
  assert.equal((await call(f, null, { mail: async () => false })).summary, "email failed");
  const mail = async (m) => (sent.push(m), true);
  assert.equal((await call(f, null, { mail })).summary, "sent");
  assert.equal(sent[0].subject, "Toolbelt: 45 new teachers");
  assert.match(sent[0].text, /and 5 more/);
  assert.equal((await call(f, null, { mail })).summary, "already sent today");
  f.state.sent = false;
  assert.equal((await call(f, null, { mail })).summary, "sent");
  assert.equal((await call(f, null, { mail })).summary, "nothing new");
  assert.equal(sent.length, 2);
});
