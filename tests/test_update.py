import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import update as u

NOW = "2027-01-05T06:00"
CFG = json.loads((Path(__file__).resolve().parents[1] / "data/sources.json").read_text())
FEED = CFG["feeds"][0]


def ics(*events):
    return "BEGIN:VCALENDAR\r\n" + "".join(
        f'BEGIN:VEVENT\r\nDTSTART:{s}\r\nDTEND:{e}\r\nUID:{uid}\r\nSUMMARY:{t}\r\nDESCRIPTION:<strong>Class Capacity:</strong> {n} of 6 spots available\\n<strong>Signup: </strong><a href="https://x.test/{uid}">go</a>\\nLearn it.\r\nEND:VEVENT\r\n'
        for uid, t, s, e, n in events) + "END:VCALENDAR"


def one(**k):
    return {"id": "e1", "title": "Stepstool Night", "org": "Shop", "type": "workshop", "skills": ["tools"], "url": "https://page.test/a",
            "sessions": [{"start": "2027-01-09T10:00", "end": "2027-01-09T12:00"}], **k}


def go(listings, pages=None, feeds=None, now=NOW):
    cfg = {**CFG, "feeds": feeds or []}
    return u.run(copy.deepcopy(listings), cfg, lambda url: (pages or {}).get(url, (0, "")), now)


class Feeds(unittest.TestCase):
    A = ("1", "MIG Welding", "20270110T010000Z", "20270110T030000Z", 2)
    B = ("2", "MIG Welding", "20270120T010000Z", "20270120T030000Z", 0)

    def pull(self, old, *events):
        return go(old, {FEED["url"]: (200, ics(*events))}, [FEED])

    def test_groups_dates_and_converts_time(self):
        out, log = self.pull([], self.A, self.B, ("3", "Laser Fundamentals", "20270110T010000Z", "20270110T030000Z", 2))
        self.assertEqual(len(out), 1)
        self.assertEqual([s["start"] for s in out[0]["sessions"]], ["2027-01-09T17:00", "2027-01-19T17:00"])
        self.assertTrue(out[0]["choose"])
        self.assertEqual(out[0]["sessions"][1]["availability"], "Full")

    def test_removed_from_calendar_and_moved(self):
        out, _ = self.pull([], self.A, ("4", "Woodshop I", "20270111T010000Z", "20270111T030000Z", 3))
        moved = ("1", "MIG Welding", "20270112T010000Z", "20270112T030000Z", 2)
        out2, log = self.pull(out, moved)
        self.assertEqual([e["title"] for e in out2], ["MIG Welding"])
        self.assertEqual(out2[0]["id"], [e for e in out if "MIG" in e["title"]][0]["id"])
        self.assertEqual(out2[0]["sessions"][0]["start"], "2027-01-11T17:00")
        self.assertEqual(len(log["removed"]), 1)

    def test_feed_down_changes_nothing(self):
        out, _ = self.pull([], self.A)
        out2, log = go(out, {FEED["url"]: (503, "")}, [FEED])
        self.assertEqual(out, out2)
        self.assertEqual(log["feed down"], ["maker-nexus"])

    def test_second_run_is_identical(self):
        ev = [("5", "Wood Box", "20270115T020000Z", "20270115T060000Z", 0), ("6", "Wood Box", "20270122T020000Z", "20270122T060000Z", 0),
              ("7", "Wood Box", "20270215T020000Z", "20270215T060000Z", 0)]
        text = ics(*ev).replace("x.test/6", "x.test/5")
        old = [one(title="Wood Box", org="Maker Nexus", id="hand1", sessions=[{"start": "2027-01-14T18:00", "end": None}])]
        first, _ = go(old, {FEED["url"]: (200, text)}, [FEED])
        second, log = go(first, {FEED["url"]: (200, text)}, [FEED])
        self.assertEqual(first, second)
        self.assertEqual((log["added"], log["changed"]), ([], []))
        self.assertIn("hand1", [e["id"] for e in second])

    def test_same_class_under_another_name_is_merged(self):
        old = one(title="MIG Welding for Beginners", org="Maker Nexus", sessions=[{"start": "2027-01-09T17:00", "end": None}])
        out, log = self.pull([old], self.A)
        self.assertEqual((len(out), log["merged"]), (1, ["MIG Welding for Beginners"]))

    def test_cut_off_calendar_changes_nothing(self):
        out, _ = self.pull([], self.A, self.B)
        out2, log = go(out, {FEED["url"]: (200, ics(self.A, self.B)[:-60])}, [FEED])
        self.assertEqual(out, out2)
        self.assertEqual(log["feed down"], ["maker-nexus"])

    def test_course_with_two_meetings_stays_one_enrolment(self):
        text = ics(("5", "Wood Box", "20270115T020000Z", "20270115T060000Z", 0), ("6", "Wood Box", "20270122T020000Z", "20270122T060000Z", 0)).replace("x.test/6", "x.test/5")
        out, _ = go([], {FEED["url"]: (200, text)}, [FEED])
        self.assertEqual((len(out), len(out[0]["sessions"]), out[0]["choose"]), (1, 2, False))


class Pages(unittest.TestCase):
    GOOD = {"https://page.test/a": (200, "Stepstool Night, January 9, 10am")}
    BAD = {"https://page.test/a": (404, ""), **{f"https://page.test/{i}": (200, "Stepstool Night Jan 9") for i in range(5)}}
    others = [one(id=f"o{i}", url=f"https://page.test/{i}") for i in range(5)]

    def test_ok(self):
        out, _ = go([one(fails=["2027-01-04"])], self.GOOD)
        self.assertEqual(out[0]["checked"], "2027-01-05")
        self.assertNotIn("fails", out[0])

    def test_hidden_only_on_third_day(self):
        ls = [one(), *self.others]
        for day, shown in (("05", True), ("06", True), ("06", True), ("07", False)):
            ls, _ = go(ls, self.BAD, now=f"2027-01-{day}T06:00")
            self.assertEqual(u.visible(ls[0]), shown, day)

    def test_blocked_never_hides(self):
        ls = [one()]
        for day in range(5, 9):
            ls, _ = go(ls, {"https://page.test/a": (403, "")}, now=f"2027-01-0{day}T06:00")
        self.assertTrue(u.visible(ls[0]))

    def test_robot_check_page_never_hides(self):
        for page in ("<title>One moment</title><script>go()</script>", "<h1>Just a moment</h1><p>Checking your browser before you continue. " + "Please wait. " * 40):
            self.assertEqual(u.look(one(), 200, page, NOW), "blocked")
        real = "<p>Our events calendar and shop news. " + "Come and visit us this winter. " * 20
        self.assertEqual(u.look(one(), 200, real, NOW), "mismatch")

    def test_many_failures_stop_the_run(self):
        with self.assertRaises(SystemExit):
            go([one(), one(id="e2")], {"https://page.test/a": (404, "")})

    def test_cancelled(self):
        ld = '<script type="application/ld+json">{"@type":"Event","eventStatus":"https://schema.org/EventCancelled"}</script>'
        out, _ = go([one()], {"https://page.test/a": (200, ld)})
        self.assertFalse(u.visible(out[0]))

    def test_past_events_go(self):
        out, log = go([one()], self.GOOD, now="2027-01-10T06:00")
        self.assertEqual(out, [])

    def test_moved_date_is_a_mismatch(self):
        self.assertEqual(u.look(one(), 200, "Stepstool Night, January 16", NOW), "mismatch")


class Photos(unittest.TestCase):
    def test_every_photo_named_exists(self):
        site = Path(__file__).resolve().parents[1] / "site"
        for rule in CFG["photos"]:
            for name in rule["photos"]:
                self.assertTrue((site / "photos" / f"{name}.jpg").exists(), name)



class Seats(unittest.TestCase):
    CLASS = one(type="class", course={"campus": "Laney", "subject": "CARP", "number": "22"})

    def ask(self, *rows, status=200, old=None):
        keys = ("campus", "subject", "catalog_nbr", "enrl_stat", "enrl_cap", "enrl_tot")
        items = [{**dict(zip(keys, r)), "campus": {"value": r[0]}} for r in rows]
        text = json.dumps({"data": {"CRM": {"p_classes_collection": {"items": items}}}})
        log = u.defaultdict(list)
        e = copy.deepcopy(old or self.CLASS)
        u.check_seats([e], CFG, lambda url, data: (status, text if status == 200 else ""), log)
        return e, log

    def test_full_class_is_hidden_and_comes_back(self):
        full, log = self.ask(("Laney", "CARP", "22", "Closed", 25, 25), ("Laney", "CARP", "221", "Open", 25, 1))
        self.assertTrue(full["closed"])
        back, _ = self.ask(("Laney", "CARP", "22", "Closed", 25, 25), ("Laney", "CARP", "22", "Open", 25, 20), old=full)
        self.assertNotIn("closed", back)
        self.assertEqual(back["availability"], "5 of 25 spots open")

    def test_full_things_are_not_shown(self):
        now = "2026-12-26T09:00"
        day = lambda d, a: {"start": f"2027-01-{d}T09:00", "end": None, "availability": a}
        self.assertTrue(u.is_full({"type": "class", "sessions": [], "availability": "Full, with 7 on the waitlist"}, now))
        self.assertTrue(u.is_full({"type": "workshop", "choose": True, "sessions": [day("05", "Full"), day("06", "Full")]}, now))
        self.assertFalse(u.is_full({"type": "workshop", "choose": True, "sessions": [day("05", "Full"), day("06", "2 of 4 spots open")]}, now))

    def test_waitlist_is_marked_full(self):
        e, _ = self.ask(("Laney", "CARP", "22", "Wait Listed", 25, 25))
        self.assertEqual((e["availability"], e.get("closed")), ("Full (waitlist open)", None))

    def test_no_answer_or_no_rows_changes_nothing(self):
        for rows, status in (((), 503), ((), 200)):
            self.assertEqual(self.ask(*rows, status=status)[0], self.CLASS)


class Links(unittest.TestCase):
    def test_sign_up_button_never_opens_a_schedule(self):
        for e in json.loads((Path(__file__).resolve().parents[1] / "data/listings.json").read_text()):
            for link in [e.get("signup") or e["url"], *(s["url"] for s in e["sessions"] if s.get("url"))]:
                self.assertNotRegex(link, r"(?i)\.pdf|searchclass|courses/search|schedulesearch|class-sched|/schedule/|^https://classes\.", e["title"])

    def test_missing_sign_up_page_is_reported(self):
        _, log = go([one(signup="https://gone.test/")], {"https://page.test/a": (200, "Stepstool Night January 9"), "https://gone.test/": (404, "")})
        self.assertEqual(log["bad signup"], ["https://gone.test/"])


if __name__ == "__main__":
    unittest.main()
