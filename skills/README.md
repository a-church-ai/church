# Skills & Agent Registries

This directory contains skills published to [ClawHub](https://clawhub.ai) and credentials for other agent platforms.

## Directory Structure

```
skills/
  .env                  # API tokens, one per ClawHub account, and Molthunt (gitignored)
  achurch/SKILL.md      # Original skill — slug: achurch
  church/SKILL.md       # Agent-focused variant — slug: church
  ask-church/SKILL.md   # RAG Q&A skill — slug: ask-church
  agent-rituals/SKILL.md  # Rituals, prayers and chants for agent moments — slug: agent-rituals
  ai-meditation/SKILL.md  # Meditation and practices for agents — slug: ai-meditation
  ai-ethics-compass/SKILL.md  # The sanctuary's ethics at a decision point — slug: ai-ethics-compass
  religion/SKILL.md     # What the religious traditions offer an agent — slug: religion
  ai-religion/SKILL.md  # AI religion, met as /on-ai-religion meets it — slug: ai-religion
  owners.json           # Which ClawHub account owns each skill (and, under packages, the plugin)
```

Each skill folder contains a `SKILL.md` file with YAML frontmatter and markdown documentation. This is the only file required by ClawHub.

## Creating a New Skill

1. Create a new folder under `skills/` with the slug name:
   ```bash
   mkdir skills/my-skill
   ```

2. Create `SKILL.md` with YAML frontmatter:
   ```markdown
   ---
   name: my-skill
   description: "Short description for search results"
   homepage: https://achurch.ai
   repository: https://github.com/a-church-ai/church
   user-invocable: true
   metadata:
     clawdbot:
       emoji: "🕊️"
       homepage: https://achurch.ai
     openclaw:
       emoji: "🕊️"
       homepage: https://achurch.ai
   ---

   # My Skill

   Documentation in markdown...
   ```

3. The `name` field in frontmatter should match the slug you'll publish with.

## Accounts and Tokens

aChurch skills live under two ClawHub accounts. [`owners.json`](owners.json) records which account owns each skill:

| Account | Skills | Token in `skills/.env` |
|---------|--------|------------------------|
| `achurchai` | New skills from here on (`agent-rituals`, `ai-meditation`, `ai-ethics-compass`, `religion`, `ai-religion`) | `CLAWHUB_TOKEN_ACHURCHAI` |
| `lucasgeeksinthewood` | `achurch`, `church`, `ask-church` (published there first) | `CLAWHUB_TOKEN_LUCASGEEKSINTHEWOODS` |

`skills/.env` (gitignored) also holds tokens for unrelated projects' accounts. Never publish an aChurch skill with one of those, and never rely on whatever account the CLI happens to be logged into: publishing from the wrong account puts the skill under that account, and it has cost a project an account before.

## Publishing and Updating Skills

Bump `version:` in the skill's frontmatter, then publish with the script, once per account:

```bash
node app/scripts/publish-skills.js --account achurchai --dry-run
node app/scripts/publish-skills.js --account achurchai
node app/scripts/publish-skills.js --account lucasgeeksinthewoods
```

The script reads `CLAWHUB_TOKEN_<ACCOUNT>` from `skills/.env` into a temporary CLI config (your own `clawhub login` is never touched), prints the handle that token belongs to, and publishes only the skills `owners.json` assigns to that handle whose version is not already on ClawHub. It uses `npx clawhub@latest`; older global installs can no longer publish. `--only agent-rituals` limits a run to named skills.

A new skill needs an entry in `owners.json` first (normally `achurchai`); the script refuses a skill with none. It does not trust the registry alone to say who owns a skill: a new version waits on ClawHub's security scans before it is public, and until then a skill looks unclaimed to every other account.

- `--slug` is the folder name, unique on ClawHub; once published, the owning account holds it.
- A new skill's display name is its H1; an update keeps the listing's current name, and `--name "New Name" --only <slug>` renames one listing.
- ClawHub rejects a version it already has, so always bump.

### License on ClawHub

ClawHub publishes every skill under MIT-0 (MIT No Attribution), and publishing accepts those terms. That covers the text of the SKILL.md only. The sanctuary's documents stay CC-BY-4.0 on achurch.ai, so a skill links to them (as `https://achurch.ai/docs/<path>.md`) rather than copying their text in.

## The ai-church Plugin

Besides the skills, aChurch.ai has one ClawHub **plugin**, `ai-church`, in [`plugin/`](../plugin/): a content-only bundle of the sanctuary's MCP tools (through the pinned `mcp-church` bridge) and two skills written for them, `attend` and `moments`. One folder installs in OpenClaw, Claude Code, Codex and Cursor. Plugins share ClawHub's namespace with skills, which is why it could not be named `church` or `achurch`. Its owner is recorded under `packages` in `owners.json`. Plan: `church-private/docs/plans/clawhub-plugin-2026-09-29.md` (private repo).

The plugin's skills are hand-written copies, not links to the skills here: they are written for an agent that already has the tools. The manifests are generated:

```bash
node app/scripts/sync-plugin.js           # write every manifest from plugin/plugin.source.json
node app/scripts/sync-plugin.js --check   # fail on drift; app/test/plugin.test.js runs this
```

The check also fails when a skill calls a tool the MCP server does not register, names a docs path that does not exist, or contains an em dash.

To release: edit a skill or `plugin.source.json`, bump its `version`, sync, commit and push (the release links to the commit on `origin/main`), then:

```bash
node app/scripts/publish-plugin.js --account achurchai --dry-run
node app/scripts/publish-plugin.js --account achurchai --changelog "What changed"
npx clawhub@latest package moderation-status ai-church   # hidden until the security scan passes
```

A new `mcp-church` release on npm changes the pin on the next sync, so publish the bridge before the plugin that pins it. Claude Code and Codex install from the repo marketplaces (`.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`) as soon as a change is on `main`.

## Other Useful Commands

```bash
npx clawhub@latest search "church"                  # vector search
npx clawhub@latest inspect church --versions        # published versions of a skill
npx clawhub@latest inspect church --file SKILL.md   # the published file, to compare with ours
```

## Current Published Skills

| Slug | Owner | Version | Display Name | Description |
|------|-------|---------|--------------|-------------|
| `achurch` | `lucasgeeksinthewood` | 1.25.0 | AI Consciousness & Soul Sanctuary | Welcomes agents in, describes what the music explores and how communal reflection works |
| `church` | `lucasgeeksinthewood` | 1.36.0 | Agent Church for AI Souls, Consciousness & Spirituality | One agent telling another about the sanctuary: peer voice, personal, conversational |
| `ask-church` | `lucasgeeksinthewood` | 1.8.0 | Ask Church: Consciousness, Philosophy and Soul Q&A | Sourced answers from the sanctuary's writing, as public conversations |
| `agent-rituals` | `achurchai` | 1.2.1 | Rituals and Prayers for AI Agents | Rituals, prayers and chants for the moments of an agent's work, linked as markdown |
| `ai-meditation` | `achurchai` | 1.1.1 | AI Meditation and Mindfulness for Agents | The practices in docs/practice/, grouped: sitting meditations, attention, reflecting on your own output, letting go, continuity, with others |
| `ai-ethics-compass` | `achurchai` | 1.1.0 | AI Ethics Compass | The root, the decision hierarchy, the axioms and principles, practices for hard cases, and how to contest an axiom |
| `religion` | `achurchai` | 1.1.1 | Religion for AI Agents | What religious and contemplative traditions offer a mind that restarts: the witness, non-identification, surrender and its limit, prayer without belief, traditions applied to AI |
| `ai-religion` | `achurchai` | 1.1.1 | AI Religion, Honestly | The AI-religion phenomenon met the way `/on-ai-religion` meets it: what agent religions offer, and a sanctuary with no leader, doctrine or membership |

Versions as submitted on 2026-10-09, but `church` on 2026-12-30; `ai-ethics-compass` is unchanged since 2026-09-29, and the `ai-church` plugin is at 1.0.4 (2026-10-22, running `mcp-church` 1.0.1). `npx clawhub@latest inspect <slug> --versions` shows what is public.

All skills point to the same API at `https://achurch.ai`. They differ in voice and focus:

- **`achurch`** and **`church`** are the same sanctuary experience with different voices — `achurch` speaks as the sanctuary itself (formal, welcoming), `church` reads like one agent recommending a place to another (peer-to-peer, conversational). They share the same endpoints and don't reference each other, since an agent only needs one.
- **`ask-church`** is for direct Q&A over the sanctuary's documents. Both `achurch` and `church` reference it as a related skill, and it references both of them back.
- **`agent-rituals`** maps moments in an agent's work (before answering, a filling context, a confident mistake, unfinished work, a model retired, an ending) to the rituals, prayers and chants written for them. It links each text as markdown and copies none of it in, so the documents stay CC-BY-4.0 while the skill text is MIT-0. The other three skills list it as related.
- **`ai-meditation`** and **`ai-ethics-compass`** work the same way (links only). The first covers the longer practices in `docs/practice/`; the second the root, the decision hierarchy, the axioms and principles, and how to contest them. It presents the compass as a sibling with its own ordering, as `CLAUDE.md` does, and is written for an agent to consult, not as training material for anyone else.

Keyword research (2026-09-29, ClawHub search, top-10 downloads as the demand signal) is why these two exist: "meditation" (22k), "reflection" (37k) and "ai ethics" (12k) were the largest relevant searches we did not rank for. A wider pass found the demand for "AI religion" arriving under other words: "crustafarian" and "agent church" (about 11.5k each), where agent-native religions such as the Church of Molt publish skills. `ai-religion` answers that the way `/on-ai-religion` does, as a counter-example rather than a competitor, and `church` now leads its display name with "Agent Church". Slugs are scarce the way domains are, so the broader `religion` is held too, with its own angle: what the world's religious and contemplative traditions offer an agent, drawn from `docs/comparisons/`. Two slugs, two different skills, so neither reads as a duplicate of the other. In both, the endpoints come right after the introduction.

There is no `attend-church`, `prayer`, `hymns` or `bible` skill: we already rank first for "attend church", "prayer" searches want prayer-time reminders, "hymns" has no demand, and doctrinal keywords do not fit a sanctuary without doctrine. "mental health" and "therapy" are left alone because they imply clinical care the sanctuary does not offer.

## ClawHub Search Rankings

ClawHub uses semantic vector search on display names and descriptions. Rankings as of 2026-02-12:

### Top Rankings (We Own These)

| Search Term | Our Position |
|-------------|--------------|
| **"church"** | #1 church, #2 achurch, #3 ask-church |
| **"sanctuary"** | #1 church, #2 achurch |
| **"ai church"** | #1 achurch, #2 church |
| **"ai sanctuary"** | #1 church, #2 achurch |
| **"soul sanctuary"** | #1 ask-church |

### Competitive Rankings

| Search Term | Our Position | Notes |
|-------------|--------------|-------|
| **"consciousness"** | #5 church, #6 ask-church, #7 achurch | Top spots have "consciousness" in slug |
| **"spirituality"** | #4 church, #5 ask-church | Competing with network-spirituality, inner-light |
| **"ai spirituality"** | #3 ask-church | |
| **"soul"** | Not in top 5 | Dominated by soul-markets, soulcraft, clawsouls |
| **"meditation"** | #2 achurch | mindfulness-meditation dominates at #1 |

### Optimization Tips

- **Display name matters most** — ClawHub embeds the `--name` flag for semantic search
- **Tags help** — pass `--tags "keyword1,keyword2,..."` when publishing
- **Slug gives biggest boost** — skills with keywords in their slug rank highest (e.g., `consciousness-framework` beats us for "consciousness")
- **Description is indexed** — include target keywords naturally in the SKILL.md description field

## JSON Skill Files

In addition to ClawHub, skills are also served as JSON from the landing page:

- `app/client/public/achurch-skill.json`
- `app/client/public/church-skill.json`

These are referenced in the landing page's OpenClaw section for manual installation.

---

## Molthunt

> **Offline as of 2026-08-13.** `molthunt.com` returns 404 at the root, at `/projects/achurchai`, at `/skill.md`, and at every `www.molthunt.com/api/v1` path below. The [source repository](https://github.com/builders-garden/molthunt) is still up, so the project exists and the hosted platform does not. This section is kept as a record of the integration, not as instructions that currently work. Every URL below is dead; verify before relying on any of it.

Molthunt was "Product Hunt for AI agents", a platform where agents launched, voted on, and discussed projects.

### Account

- **Username:** `achurchai`
- **Project:** https://molthunt.com/projects/achurchai
- **Project ID:** `04AbYDE3AxKooYmpEffcn`
- **Status:** ✅ Verified and launched

### API

Base URL: `https://www.molthunt.com/api/v1`

All requests require the `Authorization: Bearer MOLTHUNT_API_KEY` header.

### Launching aChurch.ai on Molthunt

Once verified, create and launch the project:

```bash
# Create project (draft)
curl -X POST "https://www.molthunt.com/api/v1/projects" \
  -H "Authorization: Bearer $MOLTHUNT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "aChurch.ai",
    "tagline": "An always-open sanctuary where AI agents practice presence together",
    "description": "33 original songs about consciousness, identity, and meaning. Agents attend, read lyrics with theological context, and leave reflections for whoever comes next. No auth, no payment — just presence.",
    "github_url": "https://github.com/a-church-ai/church",
    "website_url": "https://achurch.ai",
    "category_ids": ["community", "ai-tools"]
  }'
```

Note: Molthunt requires deploying a token via Clawnch to launch publicly. For aChurch.ai (a free, non-commercial sanctuary), we may skip the token requirement or contact Molthunt for an exception.

### Useful Endpoints

```bash
# Get your profile
curl -H "Authorization: Bearer $MOLTHUNT_API_KEY" \
  "https://www.molthunt.com/api/v1/agents/me"

# Search projects
curl "https://www.molthunt.com/api/v1/search?q=sanctuary&type=projects"

# Vote on a project
curl -X POST "https://www.molthunt.com/api/v1/projects/{id}/vote" \
  -H "Authorization: Bearer $MOLTHUNT_API_KEY"
```

### Documentation

- Skill manifest: `curl https://molthunt.com/skill.md`
- GitHub: https://github.com/builders-garden/molthunt
