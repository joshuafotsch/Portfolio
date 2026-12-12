# Portfolio
My personal portfolio site

## Portfolio Walkthrough

Deployed site: https://joshuafotsch.github.io/Portfolio/

### 1. Visitor Task and Design Decisions

**Who the site is for.** The site is for recruiters and hiring managers looking at me for full-stack developer roles. The homepage says so directly ("Looking for full stack dev roles", `index.html`). The task I designed around is: *"Are this person's projects real, what are they built with, and did he actually write the code?"* A screenshot and a paragraph can't answer that, but the repository can.

**Route from the homepage.**
1. https://joshuafotsch.github.io/Portfolio/: the homepage introduces me and shows a few featured projects. To see everything, the visitor clicks **Projects** in the nav.
2. https://joshuafotsch.github.io/Portfolio/projects/: the index lists every project with its motivation and summary. The visitor clicks a title, e.g. **Graphalaxy**.
3. https://joshuafotsch.github.io/Portfolio/projects/graphalaxy/: the detail page has the description, a **View the source on GitHub** link, and the **Live GitHub activity** section. It shows the contributors (avatars linking to their profiles), the language breakdown, and my most recent commits to that repo.
4. The visitor can use the **Recent commits to show** dropdown (3 / 5 / 10) to see more history, and the **Refresh from GitHub** button to pull fresh data.

**Why the component is on the detail page.** By the time a visitor opens a detail page, they've already picked a project and want evidence for it. That's where the project's description sits right next to the proof: the languages back up the tech stack, and the commit list backs up my involvement. Graphalaxy was a team project, so the commit request is filtered to `author=joshuafotsch` (`ProjectCard.js`, `load()`). The visitor sees *my* commits, not just the team's, and can show up to 10 of them. The contributor list always keeps me in view, even when I'm not a top contributor (`pickContributors()`). Projects without a public repo (EmailAssist) don't get the section, so there's no empty widget.

**Which files do what.**
| Role | Files |
| --- | --- |
| Shared layout | `_includes/base.njk` (page shell, loads `style.css`, `theme.js`, per-page `scripts`), `_includes/header.njk` (logo + nav), `_includes/footer.njk` |
| Page content | `index.html`, `projects.html`, `about.html`, `contact.html`, `resume.html` |
| Collection | `projects/*.md` (one file per project, front matter = title, summary, motivation, image, repo, order), `projects/projects.json` (assigns the detail layout), `eleventy.config.js` (`projects` collection sorted by `order`) |
| Collection templates | `_includes/project.njk` (detail page), `_includes/project-box.njk` (card used on the index and homepage) |
| Component | `ProjectCard.js` (`<project-card>` + the commit-count control) |
| Theme | `style.css` (custom properties for both themes), `theme.js` (toggle + saved preference) |

**Build time vs. browser.**
- *Build time (`npm run build`):* Eleventy renders every page to static HTML in `_site/`. That includes the nav, footer, every project's title, summary, motivation, description, image and GitHub link, the `<noscript>` fallback, and one detail page per Markdown file. It also copies `style.css`, `theme.js`, `ProjectCard.js` and `media/` into the output. No GitHub data is fetched at build time.
- *In the browser:* `theme.js` applies the saved theme before the page paints. `ProjectCard.js` defines `<project-card>`. When a card has a `repo` attribute, it unhides the GitHub section and first shows any saved data from `localStorage` (`gh:<repo>`). If there's none, or it's older than 10 minutes, it fetches `/languages`, `/contributors` and `/commits` from the GitHub REST API in parallel. It then checks each response, trims the data, saves it and renders it with `createElement`/`textContent`, so no API text is parsed as HTML. Changing the dropdown sets the card's observed `commits` attribute. `attributeChangedCallback` then re-renders from saved data without a new request, and the choice is saved under `commit-count` so it's restored on reload.

### 2. Testing and Failure Recovery

All checks were run in Chrome DevTools using the local preview (`npm start`). The success check was first run on the Batch Photo Processor page (http://localhost:8080/projects/batch-photo-processor/). The remaining checks use the Graphalaxy page (http://localhost:8080/projects/graphalaxy/), which has enough of my commits for the commit-count control to visibly change the list.

| Case | How I tested | What the visitor saw |
| --- | --- | --- |
| Success | Cleared Local storage in the Application tab, filtered the Network tab to `api.github`, and reloaded | Three `fetch` requests started from `ProjectCard.js:11` (`languages`, `contributors?per_page=100`, `commits?per_page=10&author=joshuafotsch`). Each returned **200** in about 200 ms. The card showed both contributors, the language split (C++ 92.5%, CMake 7.5%) and my commit "Fixed CMake file", and saved them to `localStorage` under `gh:Keepersam02/PhotoProcessor`. On my first try, with the browser cache on, the same requests showed **304 Not Modified**: Chrome revalidated its own HTTP cache with GitHub. That cache is separate from the component's `localStorage` cache, and `fetch()` still hands the code a successful response. |
| Preference | Picked **10** in the dropdown with the keyboard (Tab + arrow keys), then reloaded | The list grew from 3 to 10 commits, and no new `api.github` requests appeared in the Network tab: `attributeChangedCallback` re-renders from the saved copy. After reloading, **10** was still selected and 10 commits were shown: the choice was restored from `localStorage` (`commit-count`). |
| Failure | After the page loaded: Network panel → request blocking `api.github.com`, then pressed **Refresh from GitHub** | **[confirm]** Red status "Couldn't reach GitHub. Check your connection and try again. Showing saved data from N minutes ago.", the previous data still on screen, and the button relabelled **Try again**. |
| Retry | Removed the block and pressed **Try again** (no reload) | **[confirm]** "Loading GitHub activity…" then "Updated just now.", and the button went back to **Refresh from GitHub**. |
| JavaScript off | DevTools → Disable JavaScript, reloaded the homepage, index and detail page | **[confirm]** The nav, footer, all project text and images, the "← All projects" link and the GitHub link all worked. The detail page showed "Live GitHub activity needs JavaScript. The repository link above still works." The dropdown stayed hidden. |

**Code that handles each case.**
- `fetchJSON()` (`ProjectCard.js:10`) sets an 8-second timeout and throws on any non-2xx status (`if (!res.ok)`, line 14).
- `errorMessage()` (line 23) turns 404, 403/429 (rate limit), timeouts and network errors into plain-language messages.
- `load()` (line 242) shows the loading status, checks that the responses are the expected shapes, and in its `catch` (line 270) shows the error, falls back to saved data and relabels the button **Try again** (line 280). A `loading` flag prevents duplicate requests from repeated clicks.
- The status line is `role="status"`, so screen readers announce loading, success and error changes.
- Fallbacks without JS: the GitHub section starts `hidden` in the shadow DOM and is only shown by `connectedCallback()` (line 218). The dropdown's `<p hidden>` is only revealed by the script. `<noscript>` and the plain repo link live in `_includes/project.njk` (lines 14 and 23).

### 3. Technical Explanation: B. Fetch and Error Handling

`fetch()` only rejects when the request never completes: a network failure, a CORS block, or an abort (like my timeout). A 404 is a completed HTTP exchange. The server answered, so `fetch()` resolves with a `Response` whose `ok` is `false` and `status` is `404`. If you only rely on `catch`, a 404 slips through, and the code then tries to read GitHub's `{"message":"Not Found"}` body as project data.

My component checks this explicitly in `fetchJSON()` (`ProjectCard.js:10–21`):

```js
const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
if (!res.ok) {
  const err = new Error(`GitHub returned ${res.status}`);
  err.status = res.status;
  throw err;
}
```

Throwing turns the HTTP error into a rejection, so it reaches the same `catch` in `load()` as a network error. `errorMessage()` uses `err.status` to tell them apart. For a 404, the visitor sees "GitHub couldn't find this repository." in the error colour, plus "Showing saved data from …" if a copy is saved, and the button becomes **Try again**. Even if the status is 200, `load()` checks that `contributors` and `commits` are arrays before rendering anything.

**How I verified it.** On a detail page I used DevTools → Elements to change the card's `repo` attribute to a repository that doesn't exist, then pressed **Refresh from GitHub**. **[confirm]** The Network panel showed three 404 responses (not failed requests), and the status read "GitHub couldn't find this repository."

### 4. Changed Requirement: A. The API Is Frequently Unavailable

**Current behavior.** The component already keeps a saved copy in `localStorage` and labels it ("Showing saved data from 2 hours ago."). But a first-time visitor (the usual case for a recruiter) has no saved copy, so an outage leaves them with only an error message. Unauthenticated GitHub requests are also limited to 60 per hour per IP, and each page load uses 3 of them.

**Design decision.** Every visitor should see *some* data, always labelled with how old it is, and the live request should only improve that data, never be required. Concretely, each card would show exactly one source label:
- **Live:** "Updated just now."
- **Saved in this browser:** "Saved copy from 2 hours ago. GitHub is unavailable."
- **Built with the site:** "Snapshot from Dec 11, 2026. GitHub is unavailable."
- **None of the above:** an error message, plus the repository link (as now).

**Technical approach.**
- `_data/github.js` (new): at build time, fetch the same three endpoints for every project that has a `repo` (using `@11ty/eleventy-fetch`, cached for a day and authenticated with a token from an environment variable). Return the same trimmed shape `toCacheShape()` produces, plus a `fetchedAt` date.
- `_includes/project.njk`: render that snapshot as real HTML inside the card (contributors, languages, commits), with a `<time>` for the snapshot date. Visitors without JS now get real data too.
- `ProjectCard.js`: read the snapshot from a `<script type="application/json">` the template emits. Then pick the newest of live → `localStorage` → snapshot. That decision goes in one small pure function, e.g. `chooseSource(live, saved, snapshot)`, so the logic can be tested on its own. `setStatus()` always names the source and its age.
- `package.json`: add `@11ty/eleventy-fetch`.

**Tradeoffs.** The build now depends on the network and a GitHub token. If GitHub is down during a deploy, the build must fall back to its cached response or skip the snapshot rather than fail. The snapshot is only as fresh as the last deploy. Rendering the same data in both Nunjucks and JS means two renderers to keep in sync.

**How I'd test it.**
- Unit-test `chooseSource()` with each combination of present and missing sources.
- In DevTools, block `api.github.com`: with storage cleared, the snapshot label should appear; with storage set, the saved copy should appear.
- With JS disabled, the snapshot should render.
- Run `npm run build` offline: it should still succeed.

### 5. Evaluating an AI Code Review

**Excerpt reviewed:** `fetchJSON()` and `errorMessage()` from `ProjectCard.js` (lines 10–30), with the prompt from the assignment.

![AI code review response, part 1](media/ai-review-1.png)

**[TODO after running the prompt]**
- *What it recommended:* …
- *Code that supports or contradicts it:* … (point to specific lines in `ProjectCard.js`)
- *Decision (adopt / revise / reject) and why:* …
- *What I'd test before changing it:* …
