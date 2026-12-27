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
`url` is the page the daily check reads. If people sign up somewhere else, put that page in `signup`.
For colleges, `signup` is the "how to enroll" page and `apply` is true.
Laney, Alameda and Merritt classes have a `course`: the daily run looks up open seats.
Anything whose `availability` starts with "Full" is not shown, and full dates are left out. The other colleges have
`seats`: the class code and the section number for each start date. `seats.py` reads each college's own class search. Update the terms under `seats` and `colleges` in `data/sources.json` each semester,
and the section numbers with them. `soldout` marks a page that says "Sold out" in words.

## Forms

Teachers, organizations, messages, bug reports and requests go to `supabase/functions/toolbelt-teach`, which saves them in private
Supabase tables. The Supabase project is `hobby-map`, shared with Hobby Map, so everything of Toolbelt's starts with `toolbelt_`
(`supabase/tables.sql`). The email key is the secret `TOOLBELT_RESEND_API_KEY`. Nobody outside can read them. To approve or decline, change the `status` column.
Bug reports, ideas, and location and skill requests are in the `toolbelt_feedback` table: set `status` to planned, done or declined as you go.
A skill a teacher typed in is in `toolbelt_teacher_signups.other_skill`.

- Bots are slowed by a small puzzle the browser solves, and each visitor gets 10 tries an hour.
- The daily run checks that the forms work and sends one summary email of anything new.
- Settings are in the private `app_settings` table: `notify_email` (who gets the summary),
  `mail_from` (the sender, once a domain is set up in Resend), and `sites` (web addresses allowed
  to send forms, separated by commas).
- The Resend key is the project secret `RESEND_API_KEY`.
- `node --test tests/forms.test.mjs` tests the rules.

## Hosting

The site is at https://toolbelt.backtoirl.com, on Cloudflare (Workers & Pages, project `toolbelt`).
Every push goes online by itself, using `wrangler.jsonc`. The main backtoirl.com site is separate;
don't add it here. The old GitHub Pages address still gets updates, and `site/moved.js` sends its
visitors to the new one unless they have a calendar or sign-up saved there.
