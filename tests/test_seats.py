import json
import re
import sys
import unittest
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import seats
import update as u

SPOTS = lambda n, code="WELD 1", size=24, wait=0: {"code": code, "open": n, "size": size, "wait": wait}
CFG = {"colleges": {"Test College": {}}}


def one(**k):
    return {"title": "Welding (WELD 1)", "org": "Test College", "type": "class", "availability": "Full", "sessions": [{"start": "2027-02-01T18:00", "end": None}],
            "seats": {"code": "WELD 1", "sections": {"2027-02-01T18:00": "11"}}, **k}


def check(e, answer):
    log = defaultdict(list)

    def read(cfg, courses):
        if isinstance(answer, Exception):
            raise answer
        return answer
    u.check_colleges([e], CFG, read, log)
    return e, log


class Spots(unittest.TestCase):
    def test_full_and_back(self):
        e, _ = check(one(availability="5 of 24 spots open"), {"11": SPOTS(0, wait=3)})
        self.assertEqual(e["availability"], "Full")
        e, _ = check(e, {"11": SPOTS(2, wait=1)})
        self.assertEqual(e["availability"], "2 of 24 spots open, 1 on the waitlist")

    def test_nothing_changes_when_site_is_down_or_section_is_missing(self):
        for answer, where in ((OSError("down"), "feed down"), ({}, "feed down"), ({"99": SPOTS(5)}, "mismatch"), ({"11": SPOTS(5, code="ART 9")}, "mismatch")):
            e, log = check(one(), answer)
            self.assertEqual(e, one())
            self.assertEqual(len(log[where]), 1)

    def test_each_date_has_its_own_spots(self):
        two = one(choose=True, sessions=[{"start": "a"}, {"start": "b"}], seats={"code": "WELD 1", "sections": {"a": "11", "b": "12"}})
        e, _ = check(two, {"11": SPOTS(0), "12": SPOTS(4)})
        self.assertEqual([s["availability"] for s in e["sessions"]], ["Full", "4 of 24 spots open"])
        self.assertIsNone(e["availability"])

    def test_paired_class_uses_the_smaller_number(self):
        e = one()
        e["seats"]["with"] = {"code": "WELD 2", "section": "12"}
        self.assertEqual(check(e, {"11": SPOTS(9), "12": SPOTS(0, code="WELD 2")})[0]["availability"], "Full")

    def test_sold_out_words(self):
        e = {"title": "Womxn in the Woodshop", "availability": "Full (sold out)", "soldout": True, "url": "x", "sessions": []}
        u.refresh(e, "<h1>Womxn in the Woodshop</h1> Register now", {})
        self.assertEqual(e["availability"], "Spots open")
        u.refresh(e, "<h1>Womxn in the Woodshop</h1><p>Sold out! Email us</p>", {})
        self.assertEqual(e["availability"], "Full (sold out)")
        u.refresh(e, "<h1>Site maintenance</h1>", {})
        self.assertEqual(e["availability"], "Full (sold out)")


class Readers(unittest.TestCase):
    """Trimmed copies of what each college really sends."""

    def test_banner(self):
        row = lambda n, left, is_open: {"courseReferenceNumber": n, "subject": "WELD", "courseNumber": "1", "seatsAvailable": left, "openSection": is_open, "maximumEnrollment": 24, "waitCount": 0}
        web = lambda url, **k: json.dumps({"success": True, "data": [row("11", 5, True), row("12", 3, False), row("13", -1, False)]}) if "searchResults" in url else ""
        got = seats.banner(web, {"url": "", "term": "1"}, [{"code": "WELD 1"}])
        self.assertEqual({k: v["open"] for k, v in got.items()}, {"11": 5, "12": 0, "13": 0})

    def test_colleague_waitlisted_is_full(self):
        section = {"Section": {"Id": "7", "Available": 2, "Capacity": 25, "Waitlisted": 3, "AvailabilityStatus": "Waitlisted", "AreSeatCountsAvailable": True}}
        pages = {"/Courses/Search": '<input name="__RequestVerificationToken" type="hidden" value="t">',
                 "/Courses/PostSearchCriteria": json.dumps({"CourseFullModels": [{"SubjectCode": "CEM", "Number": "1", "Id": "5", "MatchingSectionIds": ["7"]}]}),
                 "/Courses/Sections": json.dumps({"SectionsRetrieved": {"TermsAndSections": [{"Term": {"Code": "T"}, "Sections": [section]}]}})}
        got = seats.colleague(lambda url, **k: pages[url], {"url": "", "term": "T"}, [{"code": "CEM 1"}])
        self.assertEqual(got["7"], {"code": "CEM 1", "open": 0, "size": 25, "wait": 3})

    def test_marin(self):
        page = "<p>Course: ACRT 102C - Intro</p> Remaining <td>Enrollment</td><td>26</td><td>5</td><td>21</td> Waitlist 26 0 26"
        got = seats.marin(lambda url: page, {"url": "", "term": "1"}, [{"sections": {"a": "13293"}}])
        self.assertEqual(got["13293"], {"code": "ACRT 102C", "open": 21, "size": 26, "wait": 0})

    def test_diablo_valley_open_and_waitlisted(self):
        row = lambda n, state, left: f'<a id="x_lbtnSectionNumber_1">{n}</a><td>HORT-168 - Nursery</td><td>{state}</td><td valign="top"> <span id="x_lblSeatsAvailable_2">{left}</span></td>'
        page = '<option value="HORT - Horticulture">' + row("8028", "Open", "30") + row("8029", "Wlst", "")
        got = seats.fourcd(lambda url, **k: page, {"url": "", "term": "T", "button": "b"}, [{"code": "HORT 168"}])
        self.assertEqual({k: (v["code"], v["open"]) for k, v in got.items()}, {"8028": ("HORT 168", 30), "8029": ("HORT 168", 0)})

    def test_foothill(self):
        page = "<h5>Section:&nbsp;</h5><p>HORT-090H-01</p><h5>Course Number&nbsp;(CRN):&nbsp;</h5><p>33324</p> Open <p>25 of 40 seats open</p>"
        self.assertEqual(seats.foothill(lambda url: page, {"url": ""}, [])["33324"], {"code": "HORT 90H", "open": 25, "size": 40, "wait": 0})


class Data(unittest.TestCase):
    def test_every_college_class_is_checked(self):
        colleges = json.loads((ROOT / "data/sources.json").read_text())["colleges"]
        for e in json.loads((ROOT / "data/listings.json").read_text()):
            if e.get("apply") or e["org"] in colleges and re.search(r"\([A-Z]+ [\w.]+\)$", e["title"]):
                self.assertTrue(e.get("course") or e["org"] in colleges and set(e["seats"]["sections"]) == {s["start"] for s in e["sessions"]}, e["title"])


if __name__ == "__main__":
    unittest.main()
