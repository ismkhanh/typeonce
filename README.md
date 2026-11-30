# TypeOnce

**Type it once. Fill every job application. Keep your private data on your laptop.**

TypeOnce is a Chrome extension. Import your resume once. Then click any field on a job application, press <kbd>Alt</kbd>+<kbd>J</kbd>, and it fills the answer.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference**: Gemini Nano on your laptop, and Gemini in the cloud for longer writing.

- **Demo pages:** https://typeonce-561a4-a28c3.web.app
- **Download:** [latest release](https://github.com/ismkhanh/typeonce/releases/latest)

## What it does

- **Fills fields** from your resume with one shortcut. A small card shows where the answer came from, with **Undo**.
- **Learns.** Type a new answer once and click **Save to TypeOnce**. Next time it is found, even when the question uses other words.
- **Writes open questions** like *"Why are you a good fit?"* from your resume and the job post. Personal details are hidden first.
- **Drafts recruiter messages.** The first one is written by AI, then saved as a template and filled on your laptop.
- **Never guesses.** Salary, visa and other private answers come only from what you saved. If it cannot find an answer, it says so.
- **Never submits.** You always press the last button. If a site blocks filling, you get a **Copy** button.

## How a fill works

```mermaid
flowchart LR
    A["Click a field<br/>press Alt+J"] --> B["Read the label,<br/>placeholder, nearby text"]
    B --> C{"Find the answer,<br/>cheapest first"}
    C -->|"1. rules and saved answers"| F["Fill it<br/>show Undo"]
    C -->|"2. Gemini Nano picks a saved key"| F
    C -->|"3. open question: Gemini writes it, masked"| F
    F --> K{"Did the site<br/>keep it?"}
    K -->|no| CP["Show the value<br/>with Copy"]
```

Most fields never need AI. When Gemini Nano helps, it sees only field names and "use when" hints, never your values.

## How Firebase AI Logic is used

Every model call goes through `runTask()` in [`src/engine/ai.ts`](src/engine/ai.ts). Each task picks its own inference mode.

| Task | Mode | Why |
| --- | --- | --- |
| Match a field to a saved answer | `PREFER_ON_DEVICE` | Fast and private. Sees keys and hints, never values. |
| Pick a dropdown option | `PREFER_ON_DEVICE` | A small choice from the field's own options. |
| Pick an option for a private answer | `ONLY_ON_DEVICE` | Visa, salary and similar never leave the laptop. |
| Read an unclear resume header | `PREFER_ON_DEVICE` | Rarely needed. The line is masked first. |
| Write a long answer or a recruiter message | `PREFER_IN_CLOUD` | Better writing. Personal details are masked first. |

- If a cloud model is busy, TypeOnce tries the next one, then falls back to Gemini Nano.
- Each card shows where the answer was made: **On this laptop** or **Cloud, masked** (from `inferenceSource`).
- The **Privacy log** shows the exact masked text that was sent.

## Privacy

Plain code, not AI, swaps private data for placeholders before any model sees it ([`src/shared/mask.ts`](src/shared/mask.ts)). The real values are put back on your laptop.

| Private data | What the AI sees |
| --- | --- |
| Your name | `[NAME]` |
| Email, phone | `[EMAIL]`, `[PHONE]` |
| Links | `[LINKEDIN_LINK]`, `[GITHUB_LINK]`, `[LINK_<NAME>]` |
| ID numbers | `[ID_NUMBER_1]` |
| Lines about visa, salary, birth date, religion, health | removed |

Job titles, companies, dates, skills and education are sent as written.

Your data (the **Vault**) is stored in IndexedDB inside the extension. Nothing syncs. You can export or delete everything from the **Privacy log** tab.

## How a resume is read

Code reads the resume. AI only helps with lines the rules are unsure of. The parser is in [`src/resume-parser/`](src/resume-parser).

1. **Read the PDF** with pdf.js: text, bold, and the URL behind each link.
2. **Find sections** (Experience, Education, Skills...) and split them into entries, one per job or school.
3. **Pull out fields with rules:** dates, contact details, job titles, companies, bullets.
4. **Ask Gemini Nano** only about unclear header lines. Its answer must appear in the line word for word, so it cannot invent a company or a date.
5. **Save to the Vault.** Every section and field gets a "use when" hint, for example *Phone: use when a phone or mobile number is asked*. You can edit these hints.

Works best on one-column text PDFs in English. Scanned PDFs and Word files are not supported yet. Steps 1–2 follow the approach of [OpenResume](https://github.com/xitanggg/open-resume); this is our own implementation.

## Try it

1. Download `typeonce-extension.zip` from the [latest release](https://github.com/ismkhanh/typeonce/releases/latest) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the unzipped folder.
3. Open the TypeOnce side panel. On the **Setup** tab, paste the App Check debug token and press **Test cloud**. *(Judges: the token is in the Devpost testing notes.)*
4. Import a resume, open the [demo pages](https://typeonce-561a4-a28c3.web.app), click a field and press <kbd>Alt</kbd>+<kbd>J</kbd> (<kbd>Option</kbd>+<kbd>J</kbd> on Mac).

**To turn on Gemini Nano:** you need desktop Chrome 139+, 22 GB of free disk, and a GPU with more than 4 GB of memory (or 16 GB RAM). Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart Chrome, then click **Download Gemini Nano** in the side panel. Without Nano, the cloud still works with the same masking.

## Build with your own Firebase project

1. In the [Firebase console](https://console.firebase.google.com): create a project, turn on **AI Logic** with the Gemini Developer API, and add a **Web app**.
2. In **App Check**, register the web app, then open **Manage debug tokens** and add a token.
3. Build:

   ```bash
   npm install
   cp typeonce.config.example.json typeonce.config.json   # paste your firebaseConfig
   npm run build                                          # then Load unpacked the dist/ folder
   ```

4. Paste your debug token on the **Setup** tab.

> [!WARNING]
> Extension pages cannot run reCAPTCHA, so App Check uses a debug token. Never commit it: anyone who has it can use your AI quota. `typeonce.config.json` is git-ignored.

## Test

```bash
npm test       # 52 unit tests: resume parser, matching, masking, hints, Vault
npm run e2e    # 44 checks in real Chrome on the demo pages (Playwright)
```

Serve the demo pages locally with `python3 -m http.server 8080 --directory demo`, or deploy them with `firebase deploy --only hosting`.

## Project layout

```
src/resume-parser/  read the PDF and turn it into Vault sections
src/engine/         ai.ts (Firebase AI Logic routes), engine.ts (fill, write, learn)
src/shared/         Vault (IndexedDB), matcher, masking, templates
src/content/        reads the field, shows the card, fills the answer
src/background/     shortcut and message relay
src/offscreen/      AI host page (Chrome's built-in AI does not run in workers)
src/sidepanel/      setup, import, Vault, templates, privacy log
demo/               fake job applications and recruiter pages
```

## Known limits

- LinkedIn changes its pages often, so recruiter details there are read on a best-effort basis.
- Names of other people inside bullets (a manager, a client) are not detected as private.

## License

Apache-2.0. See [LICENSE](LICENSE).
