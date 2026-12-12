const FETCH_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_COMMITS = 10;
const DEFAULT_COMMITS = 3;
const MAX_COMMIT_LENGTH = 50;
const COUNT_KEY = "commit-count";
const MAX_CONTRIBUTORS = 5;
const OWNER = "joshuafotsch";

async function fetchJSON(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`GitHub returned ${res.status}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return []; // empty repo: no content
  return res.json();
}

function errorMessage(err) {
  if (err.status === 404) return "GitHub couldn't find this repository.";
  if (err.status === 403 || err.status === 429)
    return "GitHub's rate limit was reached. Try again in a few minutes.";
  if (err.name === "TimeoutError") return "GitHub took too long to respond.";
  return "Couldn't reach GitHub. Check your connection and try again.";
}

function timeAgo(timestamp) {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return rtf.format(-minutes, "minute");
  if (minutes < 60 * 24) return rtf.format(-Math.round(minutes / 60), "hour");
  return rtf.format(-Math.round(minutes / (60 * 24)), "day");
}

// Top contributors by commit count, swapping me into the last spot if I'm not already there
function pickContributors(people) {
  const top = people.slice(0, MAX_CONTRIBUTORS);
  const me = people.find((p) => p.login === OWNER);
  if (me && !top.includes(me)) top[top.length - 1] = me;
  return top;
}

// Trim GitHub's large responses down to only what the card renders
function toCacheShape(langs, people, commits) {
  const total = Object.values(langs).reduce((sum, n) => sum + n, 0) || 1;
  return {
    savedAt: Date.now(),
    languages: Object.entries(langs).map(([name, bytes]) => ({
      name,
      percent: (bytes / total) * 100,
    })),
    contributors: pickContributors(people).map((p) => ({
      login: p.login,
      avatar: p.avatar_url,
      url: p.html_url,
    })),
    commits: commits.map((c) => {
      const person = c.author ?? c.committer;
      return {
        message: c.commit.message,
        url: c.html_url,
        date: c.commit.author.date,
        author: person ? person.login : c.commit.author.name,
        avatar: person ? person.avatar_url : null,
      };
    }),
  };
}

function readCache(repo) {
  try {
    const data = JSON.parse(localStorage.getItem("gh:" + repo));
    if (
      data &&
      typeof data.savedAt === "number" &&
      Array.isArray(data.languages) &&
      Array.isArray(data.contributors) &&
      Array.isArray(data.commits)
    ) {
      return data;
    }
  } catch {}
  return null; // missing, corrupt, or blocked storage → treat as no cache
}

function writeCache(repo, data) {
  try {
    localStorage.setItem("gh:" + repo, JSON.stringify(data));
  } catch {}
}

class ProjectCard extends HTMLElement {
  static observedAttributes = ["commits"];

  constructor() {
    super();
    this.loading = false;
    this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `
      <style>
        ul, ol {
          list-style: none;
          padding: 0;
          margin: 0;
        }
        #people {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
        }
        #people img {
          border-radius: 50%;
        }
        #commits li {
          display: grid;
          grid-template-columns: 32px 1fr;
          column-gap: 0.75rem;
          align-items: center;
          padding-block: 0.5rem;
        }
        #commits li + li {
          border-top: 1px solid var(--color-border);
        }
        #commits img {
          grid-row: span 2;
          border-radius: 50%;
        }
        #commits a,
        #commits .meta {
          grid-column: 2;
        }
        #commits a:link,
        #commits a:visited {
          font-weight: bold;
          color: var(--color-text, #3f2c91);
          text-decoration: none;
        }
        #commits .meta {
          font-size: 0.875rem;
        }
        figure {
          margin: 0;
          order: var(--media-order, 0);
        }
        #data {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem 2rem;
        }
        #data > section:last-child {
          grid-column: 1 / -1;
        }
        #data[hidden] {
          display: none;
        }
        #status.error {
          color: var(--color-error);
        }
        /* Matches the site's pill buttons; fallbacks are the light theme if style.css doesn't load */
        button {
          padding: 0.5em 1.5em;
          font: inherit;
          font-weight: bold;
          color: var(--color-accent, #3f2c91);
          background-color: var(--color-on-accent, #a8d8b9);
          border: var(--border, 2px solid #6a0dad);
          border-radius: 999px;
          cursor: pointer;
        }
        button:hover {
          background-color: var(--color-hover, #6a0dad);
          color: var(--color-background, #a8d8b9);
        }
        button:focus-visible {
          outline: 3px solid var(--color-focus, #3f2c91);
          outline-offset: 3px;
        }
      </style>
      <section>
        <slot></slot>
        <section id="git" aria-labelledby="git-heading" hidden>
          <h2 id="git-heading">Live GitHub activity</h2>
          <p id="status" role="status"></p>
          <button id="refresh" type="button">Refresh from GitHub</button>
          <div id="data" hidden>
            <section>
              <h3>Contributors</h3>
              <ul id="people"></ul>
            </section>
            <section>
              <h3>Languages</h3>
              <ul id="langs"></ul>
            </section>
            <section>
              <h3>Recent commits</h3>
              <ol id="commits"></ol>
            </section>
          </div>
        </section>
      </section>
      <figure>
        <slot name="media"></slot>
      </figure>
    `;
  }

  $(id) {
    return this.shadowRoot.getElementById(id);
  }

  connectedCallback() {
    const repo = this.getAttribute("repo");
    if (!repo) return;
    this.$("git").hidden = false;
    this.$("refresh").addEventListener("click", () => this.load());

    // Show saved data right away; only hit the network if it's missing or stale
    const cached = readCache(repo);
    if (cached) {
      this.render(cached);
      this.setStatus(`Updated ${timeAgo(cached.savedAt)}.`);
    }
    if (!cached || Date.now() - cached.savedAt > CACHE_TTL_MS) this.load();
  }

  // The "commits shown" control changes this attribute: re-render from saved data, no request
  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === null || oldValue === newValue) return;
    const cached = readCache(this.getAttribute("repo"));
    if (cached) this.render(cached);
  }

  setStatus(message, isError = false) {
    this.$("status").textContent = message;
    this.$("status").classList.toggle("error", isError);
  }

  async load() {
    if (this.loading) return;
    this.loading = true;
    const repo = this.getAttribute("repo");
    const base = "https://api.github.com/repos/" + repo;

    this.setStatus("Loading GitHub activity…");
    this.$("refresh").textContent = "Refresh from GitHub";

    try {
      const [langs, people, commits] = await Promise.all([
        fetchJSON(base + "/languages"),
        fetchJSON(base + "/contributors?per_page=100"),
        fetchJSON(
          `${base}/commits?per_page=${MAX_COMMITS}&author=${OWNER}`,
        ),
      ]);
      if (
        !Array.isArray(people) ||
        !Array.isArray(commits) ||
        typeof langs !== "object"
      ) {
        throw new Error("Unexpected response from GitHub");
      }
      const data = toCacheShape(langs, people, commits);
      writeCache(repo, data);
      this.render(data);
      this.setStatus("Updated just now.");
    } catch (err) {
      console.error(err);
      const cached = readCache(repo);
      this.setStatus(
        errorMessage(err) +
          (cached
            ? ` Showing saved data from ${timeAgo(cached.savedAt)}.`
            : ""),
        true,
      );
      this.$("refresh").textContent = "Try again";
    } finally {
      this.loading = false;
    }
  }

  render(data) {
    const count = Number(this.getAttribute("commits")) || DEFAULT_COMMITS;
    this.renderPeople(data.contributors);
    this.renderLangs(data.languages);
    this.renderCommitList(data.commits.slice(0, count));
    this.$("data").hidden = false;
  }

  renderCommitList(commits) {
    const list = this.$("commits");
    list.replaceChildren();
    if (commits.length === 0) {
      const li = document.createElement("li");
      li.textContent = "No recent commits.";
      list.append(li);
      return;
    }
    commits.forEach((c) => {
      const li = document.createElement("li");

      if (c.avatar) {
        const img = document.createElement("img");
        img.src = c.avatar;
        img.alt = "";
        img.width = 32;
        img.height = 32;
        img.loading = "lazy";
        li.append(img);
      }

      const a = document.createElement("a");
      a.href = c.url;
      const firstLine = c.message.split("\n")[0];
      a.textContent =
        firstLine.length > MAX_COMMIT_LENGTH
          ? firstLine.slice(0, MAX_COMMIT_LENGTH) + "…"
          : firstLine;
      a.title = c.message;

      const meta = document.createElement("span");
      meta.className = "meta";
      const time = document.createElement("time");
      time.dateTime = c.date;
      time.textContent = new Date(c.date).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      meta.append(`${c.author} · `, time);

      li.append(a, meta);
      list.append(li);
    });
  }

  renderPeople(people) {
    const list = this.$("people");
    list.replaceChildren();
    people.forEach((person) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = person.url; // links to their GitHub profile
      const img = document.createElement("img");
      img.src = person.avatar;
      img.alt = person.login;
      img.width = 32;
      img.height = 32;
      img.loading = "lazy";
      a.append(img);
      li.append(a);
      list.append(li);
    });
  }

  renderLangs(langs) {
    const list = this.$("langs");
    list.replaceChildren();
    langs.forEach(({ name, percent }) => {
      const li = document.createElement("li");
      li.textContent = `${name}: ${percent.toFixed(1)}%`;
      list.append(li);
    });
  }
}

// Page control: the "commits shown" select outside the shadow DOM sets the observed attribute.
// Runs before define() so the restored value is in place when the element upgrades.
const countSelect = document.getElementById("commit-count");
const repoCard = document.querySelector("project-card[repo]");

if (countSelect && repoCard) {
  let saved = null;
  try {
    saved = localStorage.getItem(COUNT_KEY);
  } catch {}
  if ([...countSelect.options].some((o) => o.value === saved)) {
    countSelect.value = saved;
    repoCard.setAttribute("commits", saved);
  }
  countSelect.parentElement.hidden = false; // only show the control when JS can use it
  countSelect.addEventListener("change", () => {
    repoCard.setAttribute("commits", countSelect.value);
    try {
      localStorage.setItem(COUNT_KEY, countSelect.value);
    } catch {}
  });
}

customElements.define("project-card", ProjectCard);
