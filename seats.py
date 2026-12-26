"""Open spots at each college, read from the class search the college itself publishes.

Plain rules only: no AI, no keys, no sign-in. Each reader returns
{section number: {"code": "WELD 64A", "open": 13, "size": 24, "wait": 2}} for the classes asked about.
"open" is 0 whenever the college would only take a new student on its waitlist. "size" may be None.
A site that is down or has changed raises an error, and then nothing about its classes is touched.
"""
import html
import http.cookiejar
import json
import re
import time
import urllib.parse
import urllib.request

AGENT = "toolbelt-daily-check/1.0"


class Web:
    """One visit to one site: keeps its cookies and goes slowly."""

    def __init__(self, pause=0.4):
        self.pause, self.opener = pause, urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def __call__(self, url, form=None, data=None, headers=None):
        body = urllib.parse.urlencode(form).encode() if form is not None else json.dumps(data).encode() if data is not None else None
        kind = {"Content-Type": "application/json"} if data is not None else {}
        for last in (False, True):
            time.sleep(self.pause)
            try:
                with self.opener.open(urllib.request.Request(url, body, {"User-Agent": AGENT, **kind, **(headers or {})}), timeout=30) as r:
                    return r.read(20_000_000).decode("utf-8", "ignore")
            except OSError as e:
                if last or getattr(e, "code", 500) in (400, 401, 403, 404, 410):
                    raise
                time.sleep(3)


def words(text):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text))).strip()


def banner(web, cfg, courses):
    """Santa Rosa, Chabot, Las Positas."""
    base, found = cfg["url"], {}
    web(f"{base}/term/termSelection?mode=search")
    web(f"{base}/term/search?mode=search", form={"term": cfg["term"]})
    for code in sorted({c["code"] for c in courses}):
        subject, number = code.split(" ", 1)
        web(f"{base}/classSearch/resetDataForm", form={})
        q = urllib.parse.urlencode({"txt_subject": subject, "txt_courseNumber": number, "txt_term": cfg["term"], "pageOffset": 0, "pageMaxSize": 100})
        got = json.loads(web(f"{base}/searchResults/searchResults?{q}"))
        if not got["success"]:
            raise ValueError("search refused")
        for d in got["data"] or []:
            found[d["courseReferenceNumber"]] = {"code": f"{d['subject']} {d['courseNumber']}", "open": max(0, d["seatsAvailable"]) if d["openSection"] else 0,
                                                 "size": d["maximumEnrollment"], "wait": d["waitCount"]}
    return found


def colleague(web, cfg, courses):
    """San Jose City, Cabrillo."""
    base, found, codes = cfg["url"], {}, {c["code"] for c in courses} | {c["with"]["code"] for c in courses if c.get("with")}
    token = re.search(r'__RequestVerificationToken"[^>]*value="([^"]+)', web(f"{base}/Courses/Search"))[1]
    ask = lambda path, data: json.loads(web(f"{base}/Courses/{path}", data=data, headers={"__RequestVerificationToken": token, "X-Requested-With": "XMLHttpRequest", "Accept": "application/json"}))
    got = ask("PostSearchCriteria", {"terms": [cfg["term"]], "subjects": sorted({c.split(" ")[0] for c in codes}), "locations": cfg.get("locations", []),
                                     "pageNumber": 1, "quantityPerPage": 200, "sortOn": "None", "sortDirection": "Ascending", "searchResultsView": "CatalogListing"})
    for course in got["CourseFullModels"]:
        code = f"{course['SubjectCode']} {course['Number']}"
        if code not in codes:
            continue
        for term in ask("Sections", {"courseId": course["Id"], "sectionIds": course["MatchingSectionIds"]})["SectionsRetrieved"]["TermsAndSections"]:
            for s in (x["Section"] for x in term["Sections"]):
                if term["Term"]["Code"] == cfg["term"] and s["AreSeatCountsAvailable"]:
                    found[s["Id"]] = {"code": code, "open": max(0, s["Available"]) if s["AvailabilityStatus"] == "Open" else 0, "size": s["Capacity"], "wait": s["Waitlisted"] or 0}
    return found


def fields(page):
    """Everything an ASP.NET form would send back as it stands."""
    out = {}
    attr = lambda tag, name: html.unescape((re.search(rf'\b{name}="([^"]*)"', tag) or ["", ""])[1])
    for tag in re.findall(r"<input[^>]*>", page):
        kind = attr(tag, "type")
        if kind in ("hidden", "text") or kind in ("radio", "checkbox") and 'checked="checked"' in tag:
            out[attr(tag, "name")] = attr(tag, "value") or ("on" if kind == "checkbox" else "")
    for tag, inside in re.findall(r"(<select[^>]*>)(.*?)</select>", page, re.S):
        options = re.findall(r"<option[^>]*>", inside)
        out[attr(tag, "name")] = attr(next((o for o in options if "selected=" in o), options[0] if options else ""), "value")
    return out


def fourcd(web, cfg, courses):
    """Diablo Valley, Los Medanos. The form is stepped through: college, campus, term, subject."""
    url, p, found = cfg["url"], "ctl00$PlaceHolderMain$", {}
    page = web(url)
    page = web(url, form={**fields(page), f"{p}{cfg['button']}.x": 5, f"{p}{cfg['button']}.y": 5})
    both = re.search(r'name="([^"]*)" value="(Both Locations|All Locations)"', page)
    if both:
        page = web(url, form={**fields(page), both[1]: both[2]})
    page = web(url, form={**fields(page), "__EVENTTARGET": f"{p}SEC_TERM", f"{p}SEC_TERM": cfg["term"]})
    for subject in sorted({c["code"].split(" ")[0] for c in courses}):
        choice = re.search(rf'<option[^>]*value="({subject} - [^"]*)"', page)
        got = web(url, form={**fields(page), f"{p}X_SUBJ": html.unescape(choice[1]), f"{p}btnSearch": "Search"})
        # each class starts at its section number and ends before the next one
        for block in re.split(r"(?=<a[^>]*lbtnSectionNumber)", got)[1:]:
            m = re.match(r"(\w+) .*?\b([A-Z]+)-(\w+) - ", words(block))
            state = re.search(r"<td[^>]*>\s*([^<]*?)\s*</td>\s*<td[^>]*>\s*<span[^>]*lblSeatsAvailable[^>]*>\s*(-?\d*)", block)
            if m and state:  # "Open 25", or "Wlst" or "Closed" with no number
                found[m[1]] = {"code": f"{m[2]} {m[3]}", "open": max(0, int(state[2] or 0)) if state[1] == "Open" else 0, "size": None, "wait": 0}
    return found


def foothill(web, cfg, courses):
    page, found = web(cfg["url"]), {}
    for block in re.split(r"(?=Section:)", page)[1:]:
        m = re.match(r"Section: ([A-Z ]+)-0*(\w+)-\w+ Course Number \(CRN\): (\d+) .*?(-?\d+) of (\d+) seats open", words(block))
        if m:
            found[m[3]] = {"code": f"{m[1].strip()} {m[2]}", "open": max(0, int(m[4])), "size": int(m[5]), "wait": 0}
    return found


def marin(web, cfg, courses):
    found = {}
    for number in sorted({n for c in courses for n in c["sections"].values()}):
        text = words(web(f"{cfg['url']}?TermCode={cfg['term']}&SectionNum={number}"))
        m = re.search(r"Course: (\w+ \w+) - .*Remaining Enrollment (\d+) (\d+) (-?\d+) Waitlist (\d+) (\d+)", text)
        if m:
            found[number] = {"code": m[1], "open": max(0, int(m[4])), "size": int(m[2]), "wait": int(m[6])}
    return found


READERS = {"banner": banner, "colleague": colleague, "4cd": fourcd, "foothill": foothill, "marin": marin}


def label(s):
    if not s["open"]:
        return "Full"
    return (f"{s['open']} of {s['size']} spots open" if s["size"] else f"{s['open']} spots open") + (f", {s['wait']} on the waitlist" if s["wait"] else "")


def read_college(cfg, courses, web=None):
    return READERS[cfg["kind"]](web or Web(), cfg, courses)


def apply(e, found):
    """Put the spots on a listing. Returns False when a section is missing, and leaves that date as it was."""
    c, ok = e["seats"], True
    pair = c.get("with")
    for start, number in c["sections"].items():
        s = found.get(number)
        if not s or s["code"] != c["code"]:
            ok = False
            continue
        if pair:  # a class that must be taken together with another one
            other = found.get(pair["section"])
            if not other or other["code"] != pair["code"]:
                ok = False
                continue
            s = min(s, other, key=lambda x: x["open"])
        if not e.get("choose"):
            e["availability"] = label(s)
        else:
            for session in e["sessions"]:
                if session["start"] == start:
                    session["availability"] = label(s)
                    e["availability"] = None
    return ok
