# Toolbelt

Hands-on trade learning in the SF Bay Area: volunteer builds, workshops and classes.

- `site/` is the website. It is plain HTML and JavaScript, with nothing to build.
- `update.py` is the daily pull. It uses fixed rules only: no AI and no API keys.
- `data/sources.json` lists the calendars to read, and the words that decide skills and photos.
- `data/listings.json` holds every listing. `data/last-run.md` says what the last pull changed.

Run it by hand:

    python3 update.py            # update the listings
    python3 update.py --dry-run  # only show what would change
    python3 -m unittest discover tests

GitHub runs it every morning (`.github/workflows/daily.yml`) and puts the new version online.

**To add a calendar,** add an entry under `feeds` in `data/sources.json`. Use `tribe` for WordPress
sites with The Events Calendar, and `ics` for Google Calendar and other iCal links.
**To add one listing,** copy an entry in `data/listings.json` and give it a new `id`.
