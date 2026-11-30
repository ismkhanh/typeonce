# TypeOnce: private job application copilot

**Type it once. Your data stays yours.**

TypeOnce is a Chrome extension that learns your career details once, then fills any job application and drafts recruiter messages from them. Private work runs on your laptop with Gemini Nano. Only long writing goes to the cloud, and your personal details are swapped for tokens before anything leaves the laptop.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference** (Gemini Nano in Chrome + Gemini in the cloud).

---

## What it does

| Job | How |
| --- | --- |
| **Fill** | Click a field, press <kbd>Alt</kbd>+<kbd>J</kbd> (or right-click > *Fill with TypeOnce*). The field is filled right away and a small card says where the value came from and which AI, if any, was used, with **Undo**. If a site blocks filling, the card shows the value with **Copy**. |
| **Learn** | A field it cannot answer? Type your answer, click **Save to TypeOnce**. Next time it is found, even when the question uses different words. |
| **Write** | Open questions like "Why are you a top applicant?" get a written answer from your resume and the job post. The cloud only sees masked text. |
| **Reach out** | On a recruiter's profile, click the message box and press <kbd>Alt</kbd>+<kbd>J</kbd>. The first message is drafted in the cloud; save it as a template and every later one is filled on your laptop. |

It never submits a form and never sends a message. You always press the last button.

## How Firebase AI Logic is used

All model calls go through one function, `runTask()` in [`src/engine/ai.ts`](src/engine/ai.ts). Each task has its own route:

| Task | Inference mode | Why |
| --- | --- | --- |
| Label an unclear resume header line | `PREFER_ON_DEVICE` | Only lines the rules are unsure of, with placeholders in. Every answer must appear in the line, word for word. |
| Match a field to a saved fact | `PREFER_ON_DEVICE` | Runs on every key press. Enum output. Only keys and labels are sent, never values. |
| Pick a dropdown option | `PREFER_ON_DEVICE` | Enum over the field's own options. |
| Pick an option for a sensitive fact | `ONLY_ON_DEVICE` | A sensitive value never goes to the cloud. |
| Name a newly saved fact | `PREFER_ON_DEVICE` | JSON. The value itself is never sent. |
| Write a long answer | `PREFER_IN_CLOUD` | Long input, strong writing. Personal details masked first. |
| Write a first recruiter message | `PREFER_IN_CLOUD` | Quality matters. Personal details masked first. |

- Every response's `inferenceSource` is shown on the card ("On this laptop" or "Cloud, masked") and saved in the **Privacy log**, with the exact masked text that was sent.
- **Masking is plain code, not AI** ([`src/shared/mask.ts`](src/shared/mask.ts)): every personal value the Vault knows (name, email, phone, links, location, every sensitive fact) becomes a token like `[EMAIL]`. Unknown emails and phone numbers are caught by patterns. The answer is unmasked on the laptop.
- **Most fields never reach a model.** Matching runs cheapest first: rules (`autocomplete`, input type, label patterns), then alias matching, then a written answer for open questions, then Gemini Nano picks a saved key. See [`src/shared/matcher.ts`](src/shared/matcher.ts).

## How a fill works

```
 You click a field, press the shortcut (Alt+J by default, change it at chrome://extensions/shortcuts)
        |
        v
 Read the field: label, placeholder, aria-label, name, autocomplete, nearby text, options
        |
        v
 Find the answer, cheapest first           Section pick list for "Describe your experience"
   1 rules (autocomplete, input type)      (one entry per job, project or school)
   2 aliases and "use when" hints
   3 open question -> cloud writes it, masked
   4 Gemini Nano picks a saved key, reading section and field hints (never values)
        |
        v
 Put it in the field the way typing would (React, Angular and Vue see it)
        |
   kept? ---- yes ---> "Filled" card: value, source, AI badge, Undo, Copy
        |
        no (the site threw it away) ---> card with the value and a Copy button
```

Sensitive answers, pick lists and recruiter messages are always shown first. Turn off **Fill right away** on the Setup tab to see every answer before it goes in.

## The Vault: every section says when to use it

Everything read from the resume is shown by section on the **Vault** tab, and can be searched and edited.

- Each **section** has a "Use when" line, for example *Experience: use when a form asks about work experience, employers, job titles, dates, or says "describe your experience"*.
- Each **field** has its own line, for example *Phone: use when a phone or mobile number is asked* or *ridenow_start_date: use when the start date at RideNow is asked*.
- Each private value shows what every AI sees instead, for example `AI sees [PHONE]`.
- Lines can be edited. Sections you add get a "Use when" line too.
- **Try a form question** runs the same engine on a pretend field, so you can see what would be filled, from where, and by which AI.

When the rules cannot match a field, Gemini Nano gets the keys grouped by section, each with its "Use when" line, and picks one key or NONE. It never sees the values ([`vaultIndex()`](src/engine/engine.ts), [`src/shared/hints.ts`](src/shared/hints.ts)).

## How a resume is read

Code does the reading. AI only helps where rules are unsure. The parser lives in [`src/resume-parser/`](src/resume-parser).

1. **Read the PDF** with pdf.js: each piece of text with its position and whether it is bold, plus the URL behind every link (a PDF often shows "Careem: rides, food, grocery" and hides the Play Store URL in a link annotation).
2. **Build lines**: join pieces that sit on the same line.
3. **Find sections**: a title is alone on its line, bold and in capitals, or it matches a known section name ("Work Experience", "Employment History", "Licenses & Certifications", "Core Competencies"...). Steps 1–3 follow the approach the [OpenResume](https://github.com/xitanggg/open-resume) project published; this is our own implementation under Apache-2.0.
4. **Split entries**: a new job starts at a header line after bullets, or at a new date range ("May 2022 - May 2026", "2019 - Present", "03/2021 - 01/2022").
5. **Extract fields with rules**: dates, contact details and links by pattern; bullets copied word for word; company and job title from the header line using separators and a broad list of job words (engineer, analyst, supervisor, coordinator, nurse, teacher...).
6. **Ask Gemini Nano only about unclear headers**: for example "Quarterly Insights | Kestrel". The line is masked first, and every value the model returns must appear in that line, or it is thrown away. The model can fix a guess but can never invent a company or a date.
7. **Save** as sections, entries and fields in the Vault, using the open [JSON Resume](https://jsonresume.org/schema) section names. Keys are made automatically: `careem`, `careem_company`, `careem_start_date`.

Tested on three different layouts: title and company on one line, "Title — Company, City" headers, and company and title on separate lines ([`tests/resume-parser.test.ts`](tests/resume-parser.test.ts)).

### What the MVP reads

| Section | Fields |
| --- | --- |
| Profile | name, headline, email, phone, location, summary, notes |
| Links | LinkedIn, GitHub, Google Play, App Store, any other link, each with its label |
| Experience | company, job title, location, start date, end date, every bullet |
| Education | school, degree, field of study, start date, end date, grade, details |
| Projects | name, description, link, dates, bullets |
| Skills | keyword groups |
| Certifications, Awards, Languages | name, issuer or level, date |
| Volunteering, Publications, Interests, any other heading | kept as entries you can edit |

**Works best on** text PDFs in English with one column. **Partly works on** two-column layouts and tables: anything not understood stays as plain text you can edit. **Not supported yet:** scanned image PDFs and Word files (paste the text instead).

### What counts as private

Found by code before any AI runs. Gemini Nano and the cloud both see the same placeholders; real values are put back on the laptop.

| Private data | Placeholder |
| --- | --- |
| Your name and its parts (you confirm it before import) | `[NAME]`, `[FIRST_NAME]`, `[LAST_NAME]` |
| Email addresses | `[EMAIL]`, `[EMAIL_2]` |
| Phone numbers | `[PHONE]`, `[PHONE_2]` |
| LinkedIn, GitHub | `[LINKEDIN_LINK]`, `[GITHUB_LINK]` |
| App store links, named from their link text | `[PLAY_STORE_LINK_CAREEM]`, `[APP_STORE_LINK_...]` |
| Any other link | `[LINK_<NAME>]` |
| ID numbers (Emirates ID, passport) | `[ID_NUMBER_1]` |
| Lines about visa, sponsorship, salary, birth date, nationality, religion, gender, health | removed: `[PRIVATE LINE REMOVED]` |

Not private, sent as written: job titles, companies, dates, city and country, bullets, skills, education, certifications, awards.

## Architecture

```
Job site tab                 Extension
┌──────────────┐   message   ┌────────────────┐   message   ┌─────────────────────────┐
│ Content      │ ──────────► │ Service worker │ ──────────► │ AI host (offscreen page)│
│ script       │ ◄────────── │ shortcut, menu │ ◄────────── │ Firebase AI Logic hybrid │
│ popover,     │             │ no AI here     │             │ masking, matching        │
│ insert       │             └────────────────┘             └──────┬───────────┬──────┘
└──────────────┘                                                   │           │
                     ┌────────────┐   IndexedDB (Vault)    Gemini Nano    Gemini cloud
                     │ Side panel │ ◄──────────────────►   in Chrome      masked text only
                     └────────────┘
```

- Chrome's built-in AI does not run in workers, so model calls live in an **offscreen page**, not the service worker.
- The Vault is **IndexedDB** inside the extension (offscreen pages cannot use `chrome.storage`). Nothing syncs.

## Set up (about 15 minutes)

### 1. Firebase

1. In the [Firebase console](https://console.firebase.google.com), create a project.
2. Open **AI Logic** and click **Get started**. Choose the **Gemini Developer API**.
3. Add a **Web app** to the project and copy its config object.
4. Open **App Check**. Register the web app with a provider (reCAPTCHA Enterprise is fine; the extension does not load it). Then open the app's menu, choose **Manage debug tokens**, add a token, and copy it. Extension pages cannot run reCAPTCHA, so this build uses the debug token, which the hackathon accepts.

### 2. Build

```bash
npm install
cp typeonce.config.example.json typeonce.config.json   # then paste your firebaseConfig
npm run build
```

Paste the App Check debug token on the **Setup** tab of the side panel (**Save token**). It is stored only in the extension on your laptop. You can also put it in `appCheckDebugToken` in the config file to bake it into a build for judges.

`typeonce.config.json` is git-ignored. Never commit a debug token: it lets anyone use your project's AI quota.

### 3. Load in Chrome

1. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick the `dist/` folder.
2. Click the TypeOnce icon to open the side panel.
3. After each `npm run build`, press the reload button on the TypeOnce card in `chrome://extensions`, then reload your tabs.

### 4. Turn on Gemini Nano (on-device)

Desktop Chrome 139 or newer, 22 GB free disk, and either a GPU with more than 4 GB of memory or 16 GB RAM with 4+ CPU cores.

1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, restart Chrome.
2. In the side panel, click **Download Gemini Nano** (it must be a click: Chrome only starts the download after a user action).
3. Check progress at `chrome://on-device-internals`.

Until Nano is ready, everything still works through the cloud, with the same masking.

## Test

```bash
npm test          # 48 unit tests: resume parser (3 layouts), "use when" hints, private data, matching, masking, templates, Vault
npm run e2e       # real Chrome + the extension on the demo pages: 38 checks (needs Playwright)
```

The end-to-end test runs without Firebase. It checks matching, filling right away, Undo, the Copy fallback on a strict field, Vault search and hints, learning a new fact, dropdowns, templates and the AI host relay. Model calls need your config.

### Try it by hand

Serve the demo pages:

```bash
python3 -m http.server 8080 --directory demo
# open http://localhost:8080
```

1. Import `demo/sample-resume.txt` in the side panel.
2. **Application 1**: fill name, email, phone. For *How soon can you join?*, type `30 days` and click **Save to TypeOnce**. For *Preferred work setup*, type `Hybrid` and save. Fill *Why are you a top applicant?* and open **What the cloud saw**.
3. **Application 2**: *What is your notice period?* and *Are you looking for remote, hybrid or on-site work?* are found under new words. *Describe your most relevant work experience* shows your jobs to pick from. *Current city* throws away filled text, so TypeOnce offers **Copy**.
4. **Recruiter 1**: click the invitation note, press <kbd>Alt</kbd>+<kbd>J</kbd>, then **Save as template**. **Recruiter 2**: the note is filled on the laptop straight away.
5. Turn Wi-Fi off: saved facts and templates still fill.

## Deploy

### Demo pages on Firebase Hosting (for judges)

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # pick your project
firebase deploy --only hosting
```

The pages are then live at the site named in `firebase.json` (`https://typeonce-561a4-a28c3.web.app`). Change `site` there for your own project. Judges can test there without logging in to LinkedIn.

### The extension

- **For judges:** run `npm run zip` and attach `typeonce-extension.zip` to a GitHub Release. Judges unzip it and use **Load unpacked**. The zip contains your Firebase config and debug token, so delete that debug token in App Check after judging.
- **Chrome Web Store (optional):** upload the same zip in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). Review can take days, so do not rely on it for a deadline.

## Privacy rules

- Never submits a form or sends a message.
- Sensitive facts (work authorization, visa, salary, date of birth, gender, nationality) are filled only from values you saved, never guessed or derived, always marked for review, and never sent to the cloud.
- Recruiter details are read only when you press the shortcut on their page. No background reading.
- Export or delete everything from the Privacy log tab.

## Project layout

```
src/resume-parser/  PDF reading, lines, sections, entries, field rules, private-data registry, Nano labels, Vault sections
src/shared/      types, Vault (IndexedDB), matcher, masking, templates
src/engine/      ai.ts (Firebase AI Logic routes), engine.ts (suggest, write, learn, outreach)
src/offscreen/   AI host page
src/background/  service worker: shortcut, menu, relay
src/content/     field reading, popover, insert, page context
src/sidepanel/   setup, resume import, Vault, templates, privacy log
demo/            fake job applications and recruiter pages (Firebase Hosting)
tests/           unit tests (Vitest)
scripts/         build (esbuild) and end-to-end test (Playwright)
```

## Known limits

- LinkedIn's page structure changes often; recruiter details there are read with best-effort selectors. The demo pages mark them explicitly.
- Resume import reads PDF and text. For Word files, paste the text. Scanned PDFs are not supported.
- Names of other people inside bullets (a manager, a client) are not detected as private.
- The offscreen page uses the `DOM_PARSER` reason; there is no reason value for AI yet.

## License

Apache-2.0. See [LICENSE](LICENSE).
