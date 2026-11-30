# TypeOnce: private job application copilot

**Type it once. Your data stays yours.**

TypeOnce is a Chrome extension. You give it your resume once. After that, it fills job applications and drafts recruiter messages for you.

- **Private work runs on your laptop** with Gemini Nano.
- **Only long writing goes to the cloud.** Before anything leaves the laptop, your personal details are swapped for tokens like `[EMAIL]`.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference** (Gemini Nano in Chrome + Gemini in the cloud).

**Demo pages:** https://typeonce-561a4-a28c3.web.app

**Contents:** [What it does](#what-it-does) · [Architecture](#architecture) · [Hybrid AI](#how-firebase-ai-logic-is-used) · [How a fill works](#how-a-fill-works) · [Privacy](#privacy) · [The Vault](#the-vault) · [Resume import](#how-a-resume-is-read) · [Set up](#set-up-about-15-minutes) · [Test](#test) · [Deploy](#deploy)

---

## What it does

| Feature | You do | TypeOnce does |
| --- | --- | --- |
| **Fill** | Click a field and press <kbd>Alt</kbd>+<kbd>J</kbd> (or right-click > *Fill with TypeOnce*). | Fills it right away. A small card shows where the answer came from, which AI was used (if any), and an **Undo** button. |
| **Learn** | Type an answer TypeOnce did not know, then click **Save to TypeOnce**. | Fills it next time, even when the question uses different words. |
| **Write** | Fill an open question like *"Why are you a top applicant?"* | Writes an answer from your resume and the job post. The cloud sees only masked text. |
| **Reach out** | On a recruiter's profile, click the message box and press <kbd>Alt</kbd>+<kbd>J</kbd>. | Drafts the first message in the cloud. Save it as a template, and every later message is filled on your laptop. |

If a site blocks filling, the card shows the value with a **Copy** button.

> TypeOnce never submits a form and never sends a message. You always press the last button.

## Architecture

```mermaid
flowchart LR
    subgraph tab["Job site tab"]
        CS["Content script<br/>reads the field, shows the card,<br/>puts the answer in"]
    end
    subgraph ext["Extension"]
        SW["Service worker<br/>shortcut, menu, relay<br/>(no AI here)"]
        AH["AI host (offscreen page)<br/>matching, masking, writing"]
        SP["Side panel<br/>setup, resume import, Vault,<br/>templates, privacy log"]
        V[("Vault<br/>IndexedDB")]
    end
    FAL{{"Firebase AI Logic<br/>hybrid"}}
    NANO["Gemini Nano<br/>on this laptop"]
    CLOUD["Gemini in the cloud<br/>masked text only"]

    CS <-->|message| SW
    SW <-->|message| AH
    AH <--> V
    SP <--> V
    AH --> FAL
    SP --> FAL
    FAL --> NANO
    FAL --> CLOUD
```

- **Why an offscreen page?** Chrome's built-in AI does not run in workers. So model calls live in an offscreen page, not in the service worker.
- **Why IndexedDB?** Offscreen pages cannot use `chrome.storage`. So the Vault is IndexedDB inside the extension. Nothing syncs.
- The side panel runs the same engine for resume import and **Try a form question**.

## How Firebase AI Logic is used

Every model call goes through one function: `runTask()` in [`src/engine/ai.ts`](src/engine/ai.ts). Each task has its own route.

| Task | Inference mode | Why |
| --- | --- | --- |
| Label an unclear resume header line | `PREFER_ON_DEVICE` | Only for lines the rules are unsure of. The line is masked. Every answer must appear in the line, word for word. |
| Match a field to a saved fact | `PREFER_ON_DEVICE` | Runs on every shortcut press. Enum output. Sends keys and labels only, never values. |
| Pick a dropdown option | `PREFER_ON_DEVICE` | Enum over the field's own options. |
| Pick an option for a sensitive fact | `ONLY_ON_DEVICE` | A sensitive value never goes to the cloud. |
| Name a newly saved fact | `PREFER_ON_DEVICE` | Short JSON. The value itself is never sent. |
| Write a long answer | `PREFER_IN_CLOUD` | Long input, strong writing. Personal details are masked first. |
| Write a first recruiter message | `PREFER_IN_CLOUD` | Quality matters. Personal details are masked first. |

- **You can see which AI ran.** The card shows each answer's `inferenceSource` ("On this laptop" or "Cloud, masked"). The **Privacy log** saves it too, with the exact masked text that was sent.
- **Masking is plain code, not AI** ([`src/shared/mask.ts`](src/shared/mask.ts)). Every personal value in the Vault (name, email, phone, links, location, every sensitive fact) becomes a token like `[EMAIL]`. Patterns catch unknown emails and phone numbers. The answer is unmasked back on the laptop.
- **Most fields never reach a model.** Matching tries the cheapest step first (see the next section and [`src/shared/matcher.ts`](src/shared/matcher.ts)).

## How a fill works

```mermaid
flowchart TD
    A["You click a field and press Alt+J"] --> B["Read the field<br/>label, name, autocomplete, nearby text, options"]
    B --> find
    subgraph find["Find the answer, cheapest first"]
        direction LR
        S1["1. Rules"] -->|no match| S2["2. Aliases and<br/>'use when' hints"]
        S2 -->|no match| S3["3. Open question?<br/>Cloud writes it, masked"]
        S3 -->|no| S4["4. Gemini Nano<br/>picks a saved key"]
    end
    find --> I["Put the answer in, the way typing would"]
    I --> K{"Did the site<br/>keep it?"}
    K -->|yes| F["Filled card<br/>source, AI badge, Undo"]
    K -->|no| C["Card with the value<br/>and a Copy button"]
```

- **Rules** use `autocomplete`, the input type and label patterns.
- **Gemini Nano** reads section and field hints, never the values.
- **Typing-style insert** means React, Angular and Vue pages see the new value.
- For *"Describe your experience"*, you get a pick list: one entry per job, project or school.
- Sensitive answers, pick lists and recruiter messages are always shown to you first. To check **every** answer before it goes in, turn off **Fill right away** on the Setup tab.
- <kbd>Alt</kbd>+<kbd>J</kbd> is the default shortcut. Change it at `chrome://extensions/shortcuts`.

## Privacy

**Rules**

- Never submits a form or sends a message.
- Sensitive facts (work authorization, visa, salary, date of birth, gender, nationality) are filled only from values you saved. They are never guessed or derived, always marked for review, and never sent to the cloud.
- Recruiter details are read only when you press the shortcut on their page. Nothing is read in the background.
- You can export or delete everything from the **Privacy log** tab.

**What counts as private**

Code finds private data before any AI runs. Gemini Nano and the cloud both see the same placeholders. Real values are put back on the laptop.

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

**Not private** (sent as written): job titles, companies, dates, city and country, bullets, skills, education, certifications, awards.

## The Vault

The **Vault** tab shows everything read from your resume, grouped by section. You can search it and edit it.

- **Every section and field has a "Use when" line.** For example:
  - *Experience: use when a form asks about work experience, employers, job titles, dates, or says "describe your experience"*
  - *Phone: use when a phone or mobile number is asked*
  - *ridenow_start_date: use when the start date at RideNow is asked*

  You can edit these lines. Sections you add get one too.
- **Every private value shows what the AI sees instead**, for example `AI sees [PHONE]`.
- **Try a form question** runs the same engine on a pretend field. You see what would be filled, from where, and by which AI.

When the rules cannot match a field, Gemini Nano gets the keys grouped by section, each with its "Use when" line. It picks one key or `NONE`. It never sees the values ([`vaultIndex()`](src/engine/engine.ts), [`src/shared/hints.ts`](src/shared/hints.ts)).

## How a resume is read

Code does the reading. AI only helps where the rules are unsure. The parser is in [`src/resume-parser/`](src/resume-parser).

```mermaid
flowchart LR
    P["1. Read the PDF<br/>text, bold, links"] --> L["2. Build lines"] --> S["3. Find sections"] --> E["4. Split entries<br/>one per job or school"] --> F["5. Pull out fields<br/>with rules"] --> N{"6. Header unclear?"}
    N -->|yes| NANO["Ask Gemini Nano<br/>masked line"] --> VA[("7. Save to Vault")]
    N -->|no| VA
```

1. **Read the PDF** with pdf.js: each piece of text, its position, whether it is bold, and the URL behind every link. (A PDF often shows "Careem: rides, food, grocery" and hides the Play Store URL in the link.)
2. **Build lines** from pieces that sit on the same line.
3. **Find sections.** A title is alone on its line, bold and in capitals, or it matches a known name ("Work Experience", "Employment History", "Licenses & Certifications", "Core Competencies"...).
4. **Split entries.** A new job starts at a header line after bullets, or at a new date range ("May 2022 - May 2026", "2019 - Present", "03/2021 - 01/2022").
5. **Pull out fields with rules.** Dates, contact details and links by pattern. Bullets copied word for word. Company and job title from the header line, using separators and a list of job words (engineer, analyst, supervisor, nurse, teacher...).
6. **Ask Gemini Nano only about unclear headers**, like "Quarterly Insights | Kestrel". The line is masked first. Every value the model returns must appear in that line, or it is thrown away. So the model can fix a guess, but it can never invent a company or a date.
7. **Save to the Vault** as sections, entries and fields, using the open [JSON Resume](https://jsonresume.org/schema) section names. Keys are made automatically: `careem`, `careem_company`, `careem_start_date`.

Steps 1–3 follow the approach published by the [OpenResume](https://github.com/xitanggg/open-resume) project. This is our own implementation under Apache-2.0.

Tested on three layouts: title and company on one line, "Title — Company, City" headers, and company and title on separate lines ([`tests/resume-parser.test.ts`](tests/resume-parser.test.ts)).

**Works best on** text PDFs in English with one column. **Partly works on** two-column layouts and tables: anything not understood stays as plain text you can edit. **Not supported yet:** scanned image PDFs and Word files (paste the text instead).

<details>
<summary><b>What the MVP reads</b></summary>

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

</details>

## Set up (about 15 minutes)

### 1. Firebase

1. In the [Firebase console](https://console.firebase.google.com), create a project.
2. Open **AI Logic**, click **Get started**, and choose the **Gemini Developer API**.
3. Add a **Web app** to the project and copy its config object.
4. Open **App Check** and register the web app with a provider (reCAPTCHA Enterprise is fine; the extension does not load it). Then open the app's menu, choose **Manage debug tokens**, add a token, and copy it.

> **Why a debug token?** Extension pages cannot run reCAPTCHA, so this build uses an App Check debug token. The hackathon accepts this.

### 2. Build

```bash
npm install
cp typeonce.config.example.json typeonce.config.json   # then paste your firebaseConfig
npm run build
```

Paste the App Check debug token on the **Setup** tab of the side panel and click **Save token**. It is stored only in the extension on your laptop. To bake it into a build for judges, put it in `appCheckDebugToken` in the config file instead.

> [!WARNING]
> `typeonce.config.json` is git-ignored. Never commit a debug token: anyone who has it can use your project's AI quota.

### 3. Load in Chrome

1. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the `dist/` folder.
2. Click the TypeOnce icon to open the side panel.
3. After each `npm run build`, press the reload button on the TypeOnce card in `chrome://extensions`, then reload your tabs.

### 4. Turn on Gemini Nano (on-device)

You need:

- Desktop Chrome 139 or newer
- 22 GB of free disk
- A GPU with more than 4 GB of memory, **or** 16 GB RAM with 4+ CPU cores

Steps:

1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and restart Chrome.
2. In the side panel, click **Download Gemini Nano**. (It must be a click: Chrome only starts the download after a user action.)
3. Check progress at `chrome://on-device-internals`.

Until Nano is ready, everything still works through the cloud, with the same masking.

## Test

```bash
npm test          # 52 unit tests: resume parser (3 layouts), "use when" hints, private data, matching, masking, templates, Vault
npm run e2e       # 44 checks in real Chrome with the extension on the demo pages (needs Playwright)
```

The end-to-end test runs without Firebase, so it checks everything except model calls: matching, filling right away, Undo, the Copy fallback on a strict field, Vault search and hints, learning a new fact, dropdowns, templates and the AI host relay.

### Try it by hand

Serve the demo pages:

```bash
python3 -m http.server 8080 --directory demo
# open http://localhost:8080
```

1. Import `demo/sample-resume.txt` in the side panel.
2. **Application 1:** fill name, email and phone. For *How soon can you join?*, type `30 days` and click **Save to TypeOnce**. For *Preferred work setup*, type `Hybrid` and save. Fill *Why are you a top applicant?* and open **What the cloud saw**.
3. **Application 2:** *What is your notice period?* and *Are you looking for remote, hybrid or on-site work?* are found, even with new words. *Describe your most relevant work experience* shows your jobs to pick from. *Current city* throws away filled text, so TypeOnce offers **Copy**.
4. **Recruiter 1:** click the invitation note, press <kbd>Alt</kbd>+<kbd>J</kbd>, then **Save as template**. **Recruiter 2:** the note is filled on the laptop straight away.
5. Turn Wi-Fi off: saved facts and templates still fill.

## Deploy

### Demo pages on Firebase Hosting (for judges)

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # pick your project
firebase deploy --only hosting
```

The pages go live at the site named in `firebase.json` (`https://typeonce-561a4-a28c3.web.app`). Change `site` there for your own project. Judges can test there without logging in to LinkedIn.

### The extension

- **For judges:** run `npm run zip` and attach `typeonce-extension.zip` to a GitHub Release. Judges unzip it and use **Load unpacked**.
- **Chrome Web Store (optional):** upload the same zip in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). Review can take days, so do not rely on it for a deadline.

> [!WARNING]
> The zip contains your Firebase config and debug token. Delete that debug token in App Check after judging.

## Project layout

```
src/resume-parser/  PDF reading, lines, sections, entries, field rules, private-data registry, Nano labels, Vault sections
src/shared/         types, Vault (IndexedDB), matcher, masking, templates
src/engine/         ai.ts (Firebase AI Logic routes), engine.ts (suggest, write, learn, outreach)
src/offscreen/      AI host page
src/background/     service worker: shortcut, menu, relay
src/content/        field reading, popover, insert, page context
src/sidepanel/      setup, resume import, Vault, templates, privacy log
demo/               fake job applications and recruiter pages (Firebase Hosting)
tests/              unit tests (Vitest)
scripts/            build (esbuild) and end-to-end test (Playwright)
```

## Known limits

- LinkedIn's page structure changes often, so recruiter details there are read with best-effort selectors. The demo pages mark them clearly.
- Resume import reads PDF and text. For Word files, paste the text. Scanned PDFs are not supported.
- Names of other people inside bullets (a manager, a client) are not detected as private.
- The offscreen page uses the `DOM_PARSER` reason, because Chrome has no reason value for AI yet.

## License

Apache-2.0. See [LICENSE](LICENSE).
