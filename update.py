#!/usr/bin/env python3
"""Daily listing update. Plain rules only: no AI, no API keys, no extra packages.

1. Read each public event feed in data/sources.json: add, change and remove events.
2. Open the page of every other listing and check that its title and date are still there.
3. Drop past events, then write site/events.js for the website.

A page that stops matching is flagged at once and hidden on the third day. A page that
blocks the check, or a feed that is down, changes nothing.
"""
import datetime as dt
import hashlib
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import seats

ROOT = Path(__file__).resolve().parent
TZ = ZoneInfo("America/Los_Angeles")
AGENT = "toolbelt-daily-check/1.0"
MAX_DATES = 12        # dates offered per repeating event
HIDE_AFTER = 3        # days in a row that a page fails its check
MAX_FAIL_SHARE = 0.3  # above this the network is the likelier fault, so change nothing
STOP = {"with", "volunteer", "workshop", "training", "introduction", "class", "basics", "equipment"}


# ---------- small helpers ----------
def fetch(url, data=None):
    """Return (status, text). Status 0 means no answer. With data, it is posted as JSON."""
    for wait in (0, 4):
        time.sleep(wait)
        try:
            req = urllib.request.Request(url, data=data and json.dumps(data).encode(), headers={"User-Agent": AGENT, "Accept": "*/*", **({"Content-Type": "application/json"} if data else {})})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read(60_000_000).decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504):
                return e.code, ""
            status = e.code
        except Exception:
            status = 0
    return status, ""


def site(url):
    return urllib.parse.urlsplit(url).netloc.removeprefix("www.")


def clean(text):
    text = re.sub(r"<(br|/p|/li|/h\d)[^>]*>", " ", text or "")
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", html.unescape(text)))).strip()


def shorten(text, n=160):
    text = clean(text)
    return text if len(text) <= n else text[:n - 1].rsplit(" ", 1)[0].rstrip(" ,.;:") + "…"


def norm(title):
    return re.sub(r"[^a-z0-9]+", " ", re.sub(r"\(.*?\)", " ", title.lower())).strip()


def make_id(*parts):
    return "e" + hashlib.sha1("|".join(map(str, parts)).encode()).hexdigest()[:8]


def upcoming(session, now):
    s = session["start"]
    return s >= (now if len(s) > 10 else now[:10])


# ---------- feeds ----------
def read_ics(text):
    if "BEGIN:VCALENDAR" not in text[:300] or not text.rstrip().endswith("END:VCALENDAR"):
        return None  # missing or cut short: never mistake that for cancelled events
    out = []
    for block in re.sub(r"\r?\n[ \t]", "", text).replace("\r", "").split("BEGIN:VEVENT")[1:]:
        f = {}
        for line in block.split("END:VEVENT")[0].splitlines():
            m = re.match(r"([A-Z-]+)((?:;[^:]*)?):(.*)", line)
            if m:
                f.setdefault(m[1], (m[2], re.sub(r"\\([,;\\])", r"\1", m[3].replace("\\n", " "))))
        if "DTSTART" not in f or "SUMMARY" not in f:
            continue
        desc = f.get("DESCRIPTION", ("", ""))[1]
        signup = re.search(r'Signup.{0,40}?href="(https://[^"]+)"', desc)
        spots = re.search(r"Class Capacity:\s*(?:</strong>)?\s*(\d+) of (\d+)", desc)
        ages = re.search(r"Ages:\s*(?:</strong>)?\s*(\d+\+)", desc)
        body = re.split(r"Signup:.*?</a>", desc, maxsplit=1)[-1]
        out.append({
            "uid": f.get("UID", ("", ""))[1], "title": clean(f["SUMMARY"][1]),
            "start": ics_time(*f["DTSTART"]), "end": ics_time(*f["DTEND"]) if "DTEND" in f else None,
            "url": signup[1] if signup else f.get("URL", ("", ""))[1], "desc": shorten(body), "cost": None,
            "place": clean(f.get("LOCATION", ("", ""))[1]) or None, "min_age": ages[1] if ages else None, "city": None,
            "availability": None if not spots else "Full" if spots[1] == "0" else f"{spots[1]} of {spots[2]} spots open",
            "off": f.get("STATUS", ("", ""))[1] == "CANCELLED"})
    return out


def ics_time(params, value):
    if len(value) == 8:
        return f"{value[:4]}-{value[4:6]}-{value[6:]}"
    t = dt.datetime.strptime(value[:15], "%Y%m%dT%H%M%S")
    zone = re.search(r"TZID=\"?([^;\"]+)", params)
    if value.endswith("Z"):
        t = t.replace(tzinfo=dt.timezone.utc).astimezone(TZ)
    elif zone:
        try:
            t = t.replace(tzinfo=ZoneInfo(zone[1])).astimezone(TZ)
        except Exception:
            pass
    return t.strftime("%Y-%m-%dT%H:%M")


def read_tribe(feed, get, today):
    out, url = [], f"{feed['url']}&start_date={today}"
    for _ in range(10):
        status, text = get(url)
        try:
            page = json.loads(text)
            events = page["events"]
        except (ValueError, KeyError, TypeError):
            return None  # a half-read feed must never look like cancelled events
        for e in events:
            v = e.get("venue") or {}
            place = ", ".join(clean(v.get(k)) for k in ("venue", "address", "city") if isinstance(v, dict) and v.get(k))
            day = bool(e.get("all_day"))
            title = clean(e["title"])
            out.append({
                "uid": str(e["id"]), "title": title, "url": e["url"], "desc": shorten(e.get("excerpt") or e.get("description")),
                "start": e["start_date"][:10] if day else e["start_date"][:16].replace(" ", "T"),
                "end": None if day else e["end_date"][:16].replace(" ", "T"),
                "cost": clean(e.get("cost")).replace(".00", "") or None, "place": place or None, "min_age": None, "availability": None,
                "city": clean(v.get("city")) if isinstance(v, dict) else None,
                "off": bool(re.search(r"cancell?ed", title, re.I)) or e.get("status") != "publish"})
        url = page.get("next_rest_url")
        if not url:
            return out
        if site(url) != site(feed["url"]):
            return None
    return out


def classify(title, cfg):
    if re.search(cfg["exclude"], title, re.I):
        return None
    return next((r for r in cfg["rules"] if re.search(r["match"], title, re.I)), None)


def feed_listings(feed, raw, cfg, now):
    """Group one feed's events: same sign-up link = one course; same title = dates to pick from."""
    courses = defaultdict(list)
    for r in raw:
        if r["off"] or not r["url"].startswith("https://") or not upcoming(r, now) or not classify(r["title"], cfg):
            continue
        if r["end"] and r["end"] <= r["start"]:
            r["end"] = None
        courses[(norm(r["title"]), r["url"])].append(r)
    titles = defaultdict(list)
    for (t, _), rows in courses.items():
        titles[t].append(sorted(rows, key=lambda r: r["start"]))
    out = []
    for t, group in titles.items():
        single = all(len(rows) == 1 for rows in group)
        if single:  # one row per date, next dates only, so the picker stays short
            dates = {r[0]["start"]: r[0] for r in group}
            group = [[dates[d] for d in sorted(dates)][:MAX_DATES]]
        for rows in group:
            first, rule = rows[0], classify(rows[0]["title"], cfg)
            e = {"title": first["title"], **feed["base"], "skills": rule["skills"], "desc": first["desc"],
                 "cost": first["cost"], "min_age": first["min_age"], "url": first["url"], "availability": first["availability"],
                 "beginner": None, "source": feed["name"], "choose": single and len(rows) > 1,
                 "sessions": [{"start": r["start"], "end": r["end"], **({"url": r["url"], "availability": r["availability"]} if single else {})} for r in rows]}
            if first["place"] and "venue" not in feed["base"]:
                e["venue"] = first["place"]
            if re.search(cfg["volunteer"], first["title"], re.I):
                e["type"] = "volunteer"
            if e["geo"] == "city":  # trust the event's own town over the organizer's
                town = next((c for c in cfg["cities"] if c in first["title"]), first["city"])
                if town and town != e["city"]:
                    lat, lng = cfg["cities"].get(town, (None, None))
                    e.update(city=town, lat=lat, lng=lng)
            e["id"] = e["feed_id"] = make_id(feed["name"], t, *([] if single else [first["url"]]))
            out.append(e)
    return out


def same_event(a, b):
    """The same class listed twice under slightly different names."""
    x, y = set(norm(a["title"]).split()), set(norm(b["title"]).split())
    return len(x & y) / max(1, min(len(x), len(y))) >= 0.75 and bool({s["start"] for s in a["sessions"]} & {s["start"] for s in b["sessions"]})


def merge_feed(listings, feed, fresh, log):
    """Replace this feed's listings, keeping hand-written details and ids where the class is the same."""
    org = feed["base"]["org"]
    old = [e for e in listings if e["org"] == org]
    by_id = {e["id"]: e for e in old}
    # ids stay with the same class from day to day; hand-written listings hand theirs over once
    hand = {norm(e["title"]): e for e in reversed(old) if not e.get("source")}
    kept = [e for e in listings if e["org"] != org]
    seen = set()
    for e in fresh:
        was = by_id.get(e["id"]) or next((o for o in old if e["feed_id"] == o.get("feed_id")), None) or hand.pop(norm(e["title"]), None)
        if was:
            for k in ("desc", "cost", "bring", "beginner", "photo", "skills", "min_age"):
                if was.get(k) is not None:
                    e[k] = was[k]
            starts = {s["start"] for s in was["sessions"]}
            if not e["choose"] and not was.get("choose") and {s["start"] for s in e["sessions"]} < starts:
                e["sessions"] = was["sessions"]  # the calendar shows only the first meeting of this course
            if was["id"] not in seen:
                e["id"] = was["id"]
            if {s["start"] for s in was["sessions"]} != {s["start"] for s in e["sessions"]}:
                log["changed"].append(e["title"])
        else:
            log["added"].append(f"{e['title']} ({org})")
        seen.add(e["id"])
        kept.append(e)
    now_titles = {norm(e["title"]) for e in fresh}
    for e in old:
        if norm(e["title"]) in now_titles:
            continue
        if any(same_event(e, f) for f in fresh):
            log["merged"].append(e["title"])
        elif e.get("source"):
            log["removed"].append(f"{e['title']} ({org}): no longer in the calendar")
        else:
            kept.append(e)  # listed by hand and never in this feed: its own page is checked instead
    return kept


def add_photos(listings, rules):
    """Give each new listing the least-used photo that suits its title. It keeps that photo."""
    used = Counter(e.get("photo") for e in listings)
    for e in listings:
        if not e.get("photo"):
            text = f"{e['title']} | {e['org']}"
            pool = next(r["photos"] for r in rules if re.search(r["match"], text, re.I))
            e["photo"] = min(pool, key=lambda p: used[p])
            used[e["photo"]] += 1


# ---------- page checks ----------
def json_ld(text):
    for block in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', text, re.S | re.I):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        for d in data if isinstance(data, list) else data.get("@graph", [data]) if isinstance(data, dict) else []:
            if isinstance(d, dict) and "Event" in str(d.get("@type")):
                yield d


def has_date(text, day):
    d = dt.date.fromisoformat(day[:10])
    month = f"(?:{d:%B}|{d:%b})"
    return bool(day[:10] in text or re.search(rf"\b{month}\.?\s+0?{d.day}(?:st|nd|rd|th)?\b", text, re.I)
                or re.search(rf"\b0?{d.month}/0?{d.day}\b", text) or re.search(rf"\b{d.day}\s+{month}\b", text, re.I))


def is_stand_in(text):
    """A robot check or near-empty page sent in place of the real one. It says nothing about the listing."""
    seen = clean(re.sub(r"<(script|style|noscript).*?</\1>", "", text, flags=re.S | re.I))
    return len(seen) < 300 or (len(seen) < 3000 and bool(re.search(r"captcha|not a robot|are you human|verify(ing)? (that )?you|checking your browser|just a moment|unusual traffic|access denied", seen, re.I)))


def look(e, status, text, now):
    """What the page says about a listing: ok, gone, cancelled, mismatch or blocked."""
    if status in (404, 410):
        return "gone"
    if status != 200 or not text:
        return "blocked"
    for d in json_ld(text):
        if "Cancelled" in str(d.get("eventStatus")):
            return "cancelled"
    if e.get("check") == "alive":
        return "ok"
    low = html.unescape(text).lower()
    words = [w for w in re.findall(r"[a-z]{4,}", e["title"].lower()) if w not in STOP]
    title = not words or sum(w in low for w in words) / len(words) >= 0.6
    ahead = [s for s in e["sessions"] if upcoming(s, now)]
    if not title and is_stand_in(text):
        return "blocked"
    dated = e.get("check") == "title" or not ahead or any(has_date(clean(text) + " " + text, s["start"]) for s in ahead)
    return "ok" if title and dated else "mismatch"


def refresh(e, text, log):
    """Take a new time or sold-out state from the page's own event data (Eventbrite and similar)."""
    if e.get("soldout"):  # a page that says in words when it is full
        if re.search(r"sold out|registration (is |has )?closed|added to (the )?waitlist|join (the |our )?waitlist", clean(re.sub(r"<(script|style).*?</\1>", "", text, flags=re.S)), re.I):
            e["availability"] = "Full (sold out)"
        elif norm(e["title"]).split()[0] in text.lower() and str(e.get("availability")).startswith("Full"):
            e["availability"] = "Spots open"
        return
    events = list(json_ld(text))
    if len(events) != 1 or len(e["sessions"]) != 1 or "eventbrite." not in e["url"]:
        return
    try:
        start, end = (dt.datetime.fromisoformat(events[0][k]).astimezone(TZ).strftime("%Y-%m-%dT%H:%M") for k in ("startDate", "endDate"))
    except (KeyError, ValueError, TypeError):
        return
    if e["sessions"][0]["start"] != start and end > start and not e.get("recurrence"):
        log["changed"].append(f"{e['title']}: {e['sessions'][0]['start']} to {start}")
        e["sessions"] = [{"start": start, "end": end}]
    offers = events[0].get("offers") or []
    states = [str(o.get("availability")) for o in (offers if isinstance(offers, list) else [offers]) if isinstance(o, dict)]
    if states and all("SoldOut" in s for s in states):
        e["availability"] = "Full (sold out)"
    elif any("InStock" in s for s in states) and str(e.get("availability")).startswith("Full"):
        e["availability"] = "Tickets on sale"


def check_pages(listings, get, now, log):
    todo = [e for e in listings if not e.get("source")]
    by_host = defaultdict(list)
    for u in sorted({e["url"] for e in todo} | {e["signup"] for e in listings if e.get("signup")}):
        by_host[urllib.parse.urlsplit(u).netloc].append(u)

    def visit(urls):  # one site at a time, politely
        got = {}
        for i, u in enumerate(urls):
            if i:
                time.sleep(0.5 if get is fetch else 0)
            got[u] = get(u)
        return got
    pages = {}
    with ThreadPoolExecutor(12) as pool:
        for got in pool.map(visit, by_host.values()):
            pages.update(got)
    log["bad signup"] = sorted({e["signup"] for e in listings if e.get("signup") and pages[e["signup"]][0] in (404, 410)})
    results = []
    for e in todo:
        status, text = pages[e["url"]]
        if status == 200:
            refresh(e, text, log)
        results.append((e, look(e, status, text, now)))
    bad = sum(r in ("gone", "mismatch") for _, r in results)
    if results and bad / len(results) > MAX_FAIL_SHARE:
        raise SystemExit(f"Stopped: {bad} of {len(results)} pages failed at once, so this is probably a network problem. Nothing was changed.")
    today = now[:10]
    for e, r in results:
        log[r].append(e["title"])
        if r == "ok":
            e["checked"] = today
            e.pop("fails", None)
        elif r == "cancelled":
            e["cancelled"] = True
        elif r in ("gone", "mismatch"):
            e["fails"] = sorted({*e.get("fails", []), today})


# ---------- open seats ----------
def check_seats(listings, cfg, ask, log):
    """Laney, Alameda and Merritt publish which classes are open. Full ones are hidden until a spot opens."""
    todo = [e for e in listings if e.get("course")]
    if not todo or not cfg.get("seats"):
        return
    anyof = ", ".join("{subject__contains: %s, catalog_nbr__contains: %s}" % (json.dumps(c["subject"]), json.dumps(c["number"])) for c in (e["course"] for e in todo))
    query = ("query { CRM { p_classes_collection(limit: 100, filter: {strm_descr__contains: %s, OR: [%s]}) "
             "{ items { campus subject catalog_nbr enrl_stat enrl_cap enrl_tot } } } }" % (json.dumps(cfg["seats"]["term"]), anyof))
    word = lambda v: str(v.get("value") if isinstance(v, dict) else v).strip()
    try:
        status, text = ask(cfg["seats"]["url"], {"query": query})
        rows = [{k: word(v) for k, v in r.items()} for r in json.loads(text)["data"]["CRM"]["p_classes_collection"]["items"]]
    except (ValueError, KeyError, TypeError, AttributeError):
        log["feed down"].append("Peralta open seats")
        return
    for e in todo:
        c = e["course"]
        mine = [r for r in rows if (r["campus"], r["subject"], r["catalog_nbr"]) == (c["campus"], c["subject"], c["number"]) and float(r["enrl_cap"] if r["enrl_cap"] not in ("None", "") else 0) > 0]
        if not mine:
            log["mismatch"].append(f"{e['title']}: not in the college's class list")
            continue
        e.pop("closed", None)
        opened = [r for r in mine if r["enrl_stat"] == "Open"]
        if opened:
            r = max(opened, key=lambda r: float(r["enrl_cap"]) - float(r["enrl_tot"]))
            e["availability"] = f"{float(r['enrl_cap']) - float(r['enrl_tot']):.0f} of {float(r['enrl_cap']):.0f} spots open"
        elif any("wait" in r["enrl_stat"].lower() for r in mine):
            e["availability"] = "Full (waitlist open)"
        else:
            e["availability"], e["closed"] = "Full", True


def check_colleges(listings, cfg, read, log):
    """Every other college: read its own class search. If it doesn't answer, nothing changes."""
    by_org = defaultdict(list)
    for e in listings:
        if e.get("seats") and e["org"] in cfg.get("colleges", {}):
            by_org[e["org"]].append(e)

    def visit(org):
        try:
            return read(cfg["colleges"][org], [e["seats"] for e in by_org[org]])
        except Exception as e:  # any surprise from one site must not stop the others
            print(f"{org} open spots: {type(e).__name__}: {e}", file=sys.stderr)
            return None
    with ThreadPoolExecutor(6) as pool:
        answers = list(pool.map(visit, by_org))
    for org, found in zip(by_org, answers):
        if not found:
            log["feed down"].append(f"{org} open spots")
            continue
        for e in by_org[org]:
            if not seats.apply(e, found):
                log["mismatch"].append(f"{e['title']} ({org}): not in the college's class list")


# ---------- run ----------
def run(listings, cfg, get=fetch, now=None, ask=fetch, read=seats.read_college):
    now = now or dt.datetime.now(TZ).strftime("%Y-%m-%dT%H:%M")
    log = defaultdict(list)
    with ThreadPoolExecutor(6) as pool:
        raws = list(pool.map(lambda f: read_tribe(f, get, now[:10]) if f["kind"] == "tribe" else read_ics(get(f["url"])[1]), cfg["feeds"]))
    for feed, raw in zip(cfg["feeds"], raws):
        if raw is None or (not raw and feed["kind"] == "ics"):
            log["feed down"].append(feed["name"])
            continue
        fresh = feed_listings(feed, raw, cfg, now)
        for e in fresh:
            e["checked"] = now[:10]
        listings = merge_feed(listings, feed, fresh, log)
    check_pages(listings, get, now, log)
    check_seats(listings, cfg, ask, log)
    check_colleges(listings, cfg, read, log)
    alive = []
    for e in listings:
        recurring = e["type"] == "class" and e.get("recurrence")
        if e["sessions"] and not any(upcoming(s, now) for s in e["sessions"]):
            log["ended"].append(e["title"])
        elif e["sessions"] and not recurring and not e.get("choose") and e["type"] != "volunteer" and not upcoming(e["sessions"][0], now):
            log["ended"].append(e["title"])
        else:
            alive.append(e)
    log["full"] = [f"{e['title']} ({e['org']})" for e in alive if visible(e) and is_full(e, now)]
    add_photos(alive, cfg["photos"])
    return alive, log


def visible(e):
    return not e.get("cancelled") and len(e.get("fails", [])) < HIDE_AFTER


def is_full(e, now):
    """Same rule as the site: full things are not shown, waitlist or not."""
    full = lambda x: str(x.get("availability") or "").lower().startswith("full")
    if (e["type"] == "volunteer" or e.get("choose")) and any("availability" in s for s in e["sessions"]):
        return all(full(s) for s in e["sessions"] if upcoming(s, now))
    return bool(e.get("closed")) or full(e)


def write_site(listings, today, path):
    rows = []
    for e in sorted(listings, key=lambda e: (e["sessions"][0]["start"] if e["sessions"] else "9", e["title"])):
        row = {k: v for k, v in e.items() if k not in ("evidence", "check", "course", "seats", "soldout", "source", "feed_id", "fails") and v not in (None, False)}
        if not visible(e):
            row["hidden"] = True
        elif e.get("fails"):
            row["unsure"] = True
        rows.append(json.dumps(row, ensure_ascii=False).replace("<", "\\u003c"))
    path.write_text(f'const UPDATED="{today}";\nconst EVENTS=[\n' + ",\n".join(rows) + "\n];\n")


def main():
    data = ROOT / "data"
    listings = json.loads((data / "listings.json").read_text())
    before = len(listings)
    cfg = json.loads((data / "sources.json").read_text())
    listings, log = run(listings, cfg)
    today = dt.datetime.now(TZ).strftime("%Y-%m-%d")
    lines = [f"# Daily pull, {today}", "", f"{before} listings before, {len(listings)} now, {sum(map(visible, listings)) - len(log['full'])} showing.", ""]
    names = {"added": "New", "changed": "Changed", "removed": "Removed", "merged": "Duplicates merged", "ended": "Ended", "cancelled": "Cancelled", "gone": "Page gone", "bad signup": "Sign-up page gone, needs a new link", "full": "Full, not shown",
             "mismatch": "Couldn't confirm", "blocked": "Site blocked the check (kept as is)", "feed down": "Calendars that didn't answer"}
    for k, name in names.items():
        if log[k]:
            lines += [f"## {name}: {len(log[k])}", *(f"- {x}" for x in log[k]), ""]
    report = "\n".join(lines)
    print(report)
    if "--dry-run" in sys.argv:
        return
    (data / "listings.json").write_text(json.dumps(listings, indent=1, ensure_ascii=False) + "\n")
    (data / "last-run.md").write_text(report + "\n")
    write_site(listings, today, ROOT / "site" / "events.js")


if __name__ == "__main__":
    main()
