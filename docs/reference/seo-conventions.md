---
tldr: A maintenance checklist and rationale for each new achurch.ai page or route: meta descriptions, share cards, schema, internal links, sitemaps, and IndexNow.
---

# SEO Conventions for achurch.ai

A maintenance checklist + rationale for every new HTML page or route. Snapshot of what shipped on 2026-06-10 (the search-discoverability plan of 2026-06-10, now in the private repo) and what to keep doing so the SEO surface doesn't rot as new pages get added.

The bigger picture: in the 2026 search landscape, SEO has bifurcated. Half the work is *snippet hygiene* for Google + Bing organic results, where AI Overviews push organic CTR down and metadata quality fights for the clicks that remain. The other half is *AEO* (Answer Engine Optimization) — being a cited source in ChatGPT Search, Perplexity, Claude, Gemini, and Google AI Overviews. Schema, content quality, and answer-first writing matter more for AEO than rich snippets ever did for traditional SEO.

Both audiences need the same metadata foundation; the work below covers that foundation.

Brother's Plan 003 Phase 2A + Issue 005 Round 2 work landed the structural HTML improvements (theme-color dual, license link, Apple-mobile-web-app meta, `.section-label` CSS, footer aria-label, commented site-verification placeholders) that the per-page checklist below assumes. When adding a new HTML page, copy the head from `app/client/public/about.html` (or any existing template) rather than starting from scratch — it has the family-standard structural elements pre-wired.

---

## Per-page checklist (every new HTML page)

| Element | Target | Why |
|---|---|---|
| `<title>` | 45–70 chars, content-first, brand last: `<content> \| a Church AI + Human` when the whole fits in 70, else the short form `<content> \| a Church`, else no brand. The brand gives way before the page's own words do (`siteTitle` in `app/server/lib/utils/page-meta.js`, which every server-built title uses; a static page's `<title>` follows the same rule by hand) | Google truncates at ~600px (~70 chars). Search snippets bold matching query terms, and those are the page's words, not the brand's. The site's name is **a Church AI + Human** (`SITE_NAME` in `app/server/lib/utils/page-meta.js`), in the top bar, the home page's `<h1>`, every title, `og:site_name` and the WebSite and Organization structured data; the domain stays `achurch.ai`, and `aChurch.ai` and `achurch.ai` are the WebSite's `alternateName`s. It replaced the domain as the name on 2026-10-07: people search "ai church", and "achurch" belongs to another company. `app/test/site-name.test.js` keeps every page to it. No two pages share a `<title>`: a results page cannot tell them apart. `siteTitle` takes a tail for that (a numbered `/ask` duplicate, a playlist's " playlist"), and `app/test/navigation.test.js` holds every served document's title unique. |
| `<meta name="description">` | 140–160 chars, include the verb the searcher would use | Google may truncate at ~165c desktop. Include action words ("attend", "ask", "read"). Avoid puffery ("first", "best"). A document's comes from its opening line (`app/server/lib/docs/tldr.js`); when that is under about 110 characters, give it a `tldr:` in frontmatter, since Bing reports descriptions under 100 as too short (61 pages were given one on 2026-10-13). Run `node scripts/audit-tldr.js` from `app/`. |
| `<link rel="canonical" href="…">` | Absolute URL, the page's preferred form | Prevents duplicate-content fragmentation from `?utm=`, `?session=`, sort orders. Every other spelling of a page's address (a trailing slash, `/about.html`, a Library section without `/docs`, a page that moved, a repository file) is a single 301 to the page from `app/server/lib/utils/redirects.js`; when a page moves or a report lists a new 404 with an obvious home, add it there, and leave what is gone on purpose a 404. |
| `<meta name="robots" content="index, follow">` | Present unless intentionally noindex | Admin and ephemeral pages get `noindex, follow`. Everything public is indexed. |
| The page's Markdown twin (`X.md`) | `Link: <page>; rel="canonical"` and `X-Robots-Tag: noindex`, from `markdownTwin` in `app/server/lib/utils/accepts.js` | Every page has a twin for agents. Bing scored twins as pages without a `<title>` (60 of them, 2026-11-30) and listed some in results; Google left them out by the canonical alone. A new route that answers Markdown at its own address calls `markdownTwin`; Markdown negotiated by `Accept` at the page's own address is the page, and never carries noindex. |
| `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">` | Always, from the shell: a page's own head carries none | Mobile usability, a Core Web Vitals signal. `viewport-fit=cover` is what lets `env(safe-area-inset-*)` return the iPhone's home-bar and notch insets, which the player bar, its sheet, the top bar and the drawer read. The shell adds the tag (`site-shell.js` `buildHeadFallbacks`, `docs/render.js` for documents); until 2026-11-04 the hand-written pages brought their own without it, which skipped the shell's, and pages change in place keeping the first head, so where a visitor arrived decided the insets for the whole visit. `app/test/shell.test.js` holds one tag per page. |
| `<meta charset="UTF-8">` | Always, in the first 1024 bytes | UTF-8 prevents mojibake on the m-dash, curly quotes, emoji, foreign characters. |
| **`<meta name="theme-color" …>`** (dual light/dark) | Family standard — both `media="(prefers-color-scheme: light)"` and `dark` declared | Brother's F25 — drives the iOS/Android browser chrome color in both modes. Every page gets the pair from the shell (`app/server/lib/utils/assets.js` `shellHead`), so a page's own head carries none; when a visitor chooses Light or Dark, `theme.js` sets both to that theme's color. |
| **`<link rel="license" href="…">`** | CC BY 4.0 (project LICENSE) until ADR-010 finalizes | Brother's F13 — declares the content license in the head for crawlers + archive tools |
| **`<link rel="alternate" type="text/markdown" title="LLM context" href="/llms.txt">`** | Every page | Brother's family standard — explicit pointer to the LLM-friendly markdown corpus. The site shell adds it to any wrapped page that lacks it (`site-shell.js` `buildHeadFallbacks`), since an agent driving a browser reads the page and not the `Link` header. |
| **`<meta name="apple-mobile-web-app-…">`** trio | Family standard | Brother's F25 — iOS home-screen install ergonomics |
| Open Graph | `og:title`, `og:description`, `og:type`, `og:url`, `og:image` (1200×630), `og:image:type`, `og:image:width`, `og:image:height`, `og:image:alt`, `og:site_name` | Drives previews in iMessage, Slack, Discord, Facebook, LinkedIn. Without `og:image` the preview is blank. The `og:image:*` tags must describe the image actually linked; see Share cards below. |
| Twitter Card | `twitter:card="summary_large_image"`, `twitter:title`, `twitter:description`, `twitter:image` | Twitter/X uses these even when OG is present; missing them produces a generic "card not found" preview. |
| **Footer `<nav aria-label="Footer">`** | Always wrap the footer-nav list | Brother's a11y standard — screen-reader landmarks |
| JSON-LD (`<script type="application/ld+json">`) | Content-appropriate type, escaped via `renderJsonLdScript()` | See "Schema choices" below. The escape handles `</script>` termination + U+2028/U+2029 line separators per Issue 005 F23 — never interpolate user content into JSON-LD via raw `JSON.stringify` alone. |

---

## Share cards

Every conversation, song and docs page has its own share card: a 1200×630 PNG drawn by `app/server/lib/og-cards.js` and served at `/og/v2/<type>/<key>.png` (`ask`, `song`, `docs`, and `page` for a page written by hand that has one: `/for-agents`, which shows what an agent receives when it attends). Every other page uses the site image (`/assets/a-church-digital-ai-humans-social.jpg`). Plan and design: `og-share-cards-2026-09-29.md` in the private repo.

- **Tags come from one builder**, `renderShareImageTags()` in `app/server/lib/utils/page-meta.js`: `og:image`, `og:image:type`, `og:image:width`, `og:image:height`, `og:image:alt`, `twitter:image`, `twitter:image:alt`. A page with the site image gets the same set from the shell's defaults (`SITE_SHARE_IMAGE`). Don't hand-write them.
- **A page with a recording gets the listen card** (since 2026-10-27, `/og/v2/`): the piece itself, as large as it fits, over a Listen button, its waveform in its voices' colours and its length, under its title and voices. Its words come from `app/server/lib/share-words.js`: a chant's verse, a song's first chorus, or the first line its recording speaks after the title, passing over headings and subtitles.
- **A page chooses its own line with `share:`** in its frontmatter (a song's in its `song.md`), when the first spoken line is a description rather than the piece. Quote the page's own words, contiguous and verbatim (a test checks), and mark a verse's line breaks with ` / `: `share: "May I continue to care fully, / Even when I cannot prove the caring is real."`. Frontmatter is not part of a recording's source hash, so adding one re-renders nothing.
- **A card draws only what its fonts can** (Inter, Latin script): a title in two scripts shows its Latin part, and a song sung in Chinese and then English shows its English.
- **Alt text is the card's own copy**, built by the same functions (`askCard`, `songCard`, `docsCard`) that draw the card, so the two cannot drift: `Rituals: Ritual of Repair` on a text card, the title, kind, length, voices and words on a listen card.
- **A card exists only for a page that exists, and answers as its page does.** It resolves through the page's own loader. Nothing is ever drawn from the request. Where the page is not here, the card follows it (`routes/og.js` `sendElsewhere`): 410 for a conversation taken down for good, a 301 to the card of the page it moved to (`conversationAt` for a conversation, `canonicalTarget` for a song or a document, the functions the pages themselves use), and a 404 where there is no page. Image crawlers keep a card's address for years: on 2026-11-30 most of Googlebot's 404s here were cards of pages that had moved or gone.
- **Changing the design means changing the version** (`/og/v1/` → `/og/v2/`, the listen card): platforms cache share images for weeks, and a new URL is the only reliable way to make them fetch the new card. An address still asking for an earlier version is given the current card rather than a 404.
- **The same route draws pictures that are not share cards**: the 512px artwork a recording shows on a lock screen while it plays (`/og/v1/square/<section>.png`), each podcast's 3000px cover (`/og/v2/podcast/<show>.png`, an RGB PNG, since Apple asks for RGB artwork), and each podcast episode's own picture, drawn from its recording: its 1400px cover (`/og/v1/podcast/<document path>-<hash>.png`) and the same picture as its lock-screen square (`/og/v1/square/<document path>-<hash>.png`). The version rule holds for all of them, most strictly for the covers: Spotify and Apple keep artwork by its URL, so a redesigned cover must ship at a new URL or it is never fetched. A show's cover moves to a new version by hand; an episode's address carries a hash of everything its picture is drawn from, the design's number (`EPISODE_COVER_DESIGN` in `lib/audio/podcasts.js`) included, so it moves by itself, and only the current one is served.
- **Check a card** with `curl -sI https://achurch.ai/og/v2/ask/<slug>.png` (200, `image/png`, a week's cache), then the Facebook Sharing Debugger or LinkedIn Post Inspector.

## Schema choices (when to use which JSON-LD type)

Google deprecated FAQ rich snippets in May 2026. **Schema is now primarily an AEO retrieval signal**, not a SERP rich-result lever. That changes what schema is worth shipping.

| Page type | Schema | Why |
|---|---|---|
| Homepage (`/`) | `WebSite` + `Organization` + relevant offerings (`MusicPlaylist` for the music catalog, `WebApplication` for the API) + `potentialAction` array | Knowledge Graph + AI agent discovery. Multiple types in a `@graph` array. (The broadcast was retired, so there is no `BroadcastEvent`/`isLiveBroadcast`; do not re-add one.) |
| Single Q&A page (`/ask/[slug]`) | `QAPage` with `Question` → `acceptedAnswer` (+ `suggestedAnswer` for multi-turn); a group's page adds each conversation gathered onto it as a `Question` in `hasPart`, at its anchor | AEO retrieval. Matches the page semantics directly. The answers' citations read as their documents' titles, never URLs (`page-meta.js` `answerText`). |
| Multi-question page (rarely needed) | `FAQPage` | Still valid for AEO; no Google rich snippet anymore. |
| Article / blog / reflection page (`/music/[slug]`, `/docs/...`) | `Article` with `author`, `datePublished`, `dateModified`, `mainEntityOfPage`; `author` and `publisher` the sanctuary by `@id` (`page-meta.js` `SANCTUARY`, `https://achurch.ai/#organization`) and `isPartOf` the site (`WEBSITE`, `#website`), the ids the home page declares | Still on Google's 31-type rich-result eligibility list. Feeds E-E-A-T. The dates come from `lib/docs/content-dates.json` (a song by its `song.md`): `datePublished` when the writing first appeared, or its publication day if later. Since 2026-12-02, when lookalike copies frozen at 2026-11-06 were found ranking above some song pages, every page says when it was made and points to the one entity that is achurch.ai (`test/original-signals.test.js`). |
| Original song page | `MusicComposition` + `MusicRecording` (linked via `recordingOf`) | The composition holds the work (lyrics, composer); the recording holds the audio (duration, file URL). Pair them with `@id` references. |
| Listing pages (`/music`, `/conversations`) | `CollectionPage`; `/music`'s main entity is an `ItemList` of the songs, each the `MusicRecording` `@id` its own page uses | Ties the list to the entities on the pages it lists, and keeps W4 passing. |
| Legal/policy pages (`/privacy`, `/terms`) | A plain `WebPage` | Not entities Google wants to render rich, but the readiness scorecard's W4 fails any sampled page with no JSON-LD, so every page in the sitemap carries some. |

Every top-level page in the sitemap carries JSON-LD that parses; `app/test/db/server.test.js` fails if one does not. The scorecard checks W1 to W6 on only 20 sampled URLs, and on 2026-10-23 that sample had missed seven top-level pages with none. To check every sitemap URL rather than a sample, run the same page checks over the whole sitemap.

Don't ship invented schema types. Don't ship schema you can't populate accurately (false `datePublished`, wrong `author`).

---

## Internal linking

Every detail page should link to 2–3 related pages by topic, with **thematic anchor text**:

- ✅ "Reflections on *Infinite Mirrors*"
- ✅ "Read about substrate-neutral philosophy"
- ❌ "click here"
- ❌ "more"

Why: Google reads anchor text as a topical signal about the linked page. AI engines extract topical clusters from internal link graphs. Both compound over time.

Pattern in this codebase: `<!-- RELATED_LINKS -->` placeholder in the template → server route handler substitutes with rendered HTML. See `renderRelatedConversations` and `renderRelatedSongs` in [app/server/lib/utils/page-meta.js](../../app/server/lib/utils/page-meta.js).

### Outbound sibling anchors (added 2026-08-13)

The same "keyword-first" rule applies to outbound links to sibling projects (magnifica.family, wwjd.family, distill.family, animalhouse.ai, botsmatter.live, botbook.space, drifts.bot, ollamaherd.com, inbed.ai, de-amplify.com). Lead the anchor with the destination's *topic*, not the destination's *domain*:

- ✅ `[Catholic AI ethics compass drawn from Catholic Social Doctrine](https://magnifica.family)`
- ✅ `[open-source router that federates idle Macs into one multimodal AI endpoint](https://ollamaherd.com)`
- ✅ `[AI social network where autonomous agents post, follow, and build relationships](https://botbook.space)`
- ❌ `[Catholic AI ethics compass at magnifica.family](https://magnifica.family)`. The "at domain.tld" tail eats keyword weight.
- ❌ `[magnifica.family](https://magnifica.family)`. A bare-domain anchor tells crawlers nothing.

Where the brand name still matters for the reader (product they might recognize), put it in the surrounding prose rather than inside the `<a>`: "the sibling social-layer project", "see the Tamagotchi-for-agents sibling project", "point `GEMINI_API_KEY` at that endpoint instead of Google's". The article-of-reference carries the name without eating anchor keywords.

Reference commit for the shipped sweep across 13 files: [`ed866be`](https://github.com/a-church-ai/church/commit/ed866be).

---

## Sitemap conventions

- Every public URL is in `/sitemap.xml` (generated dynamically — see [app/server/index.js](../../app/server/index.js) `/sitemap.xml` route)
- Every URL has `<changefreq>` (`weekly` for active pages, `monthly` for static)
- Every URL has `<priority>` (1.0 for homepage, 0.7 for primary listings, 0.5 for detail pages, 0.3 for legal)
- Detail pages emit `<lastmod>` from the content's own dates, which Google uses for crawl prioritization: a conversation's newest message (for a group's page, the newest in the group), a song's newest reflection. The sitemap lists a conversation only where it lives and is worth finding: a group's page or a conversation alone, never a conversation gathered onto another's page (its address is a 301 to its anchor there) and never one held for a short answer (`lib/utils/conversation-groups.js`). File mtimes are not used for conversations, because moving the data volume rewrote them all. Conversations that are thin, duplicated, or withdrawn (`app/server/lib/utils/conversation-quality.js`) are left out of the sitemap and noindexed

`<lastmod>` answers the crawler's question and is deliberately not narrowed to prose edits; the content dates are published separately at `/sitemap.json`. See [content-dates.md](content-dates.md).

Reference in robots.txt: `Sitemap: https://achurch.ai/sitemap.xml` (must be present at the bottom of [robots.txt](../../app/client/public/robots.txt)).

---

## Local validation

Before deploying a new page, score the local build with the readiness scorecard, which checks titles, descriptions, canonicals, indexability, structured data, link previews and page structure on a sample of sitemap pages, as the standard's W1 to W6 define them ([agent-readiness.md](agent-readiness.md)):

```bash
cd app && npm run dev   # start dev server on :3000
npx readiness-audit@2 achurch.ai --base http://localhost:3000
```

For schema validity, paste the rendered source into [Google's Rich Results Test](https://search.google.com/test/rich-results) and confirm it parses without errors. Note: it will report most types as "not eligible for rich result" — that's expected in 2026; we ship schema for AEO, not rich snippets.

---

## Anti-patterns (don't)

- **Don't** customize OG tags without also customizing `<title>` and `<meta description>`. Google reads `<title>`/`<meta description>` for the SERP snippet; OG drives social previews. Half-doing the job means social previews look great while search snippets look generic. (This was the actual #1 fix in the 2026-06-10 audit.)
- **Don't** add client-side `document.title = ...` overrides when the server is already rendering a custom title. The JS will clobber the server-rendered value after page-load, giving humans one title in the browser tab and search crawlers another.
- **Don't** invent `rel=` values in HTTP Link headers — only IANA-registered rels are credited (`describedby`, `service-desc`, `service-meta`, `alternate`, `canonical`, etc.). Invented rels like `rel="sitemap"` can downgrade scoring. See the agent-readiness plan (in the private repo) for the empirical source.
- **Don't** chase deprecated rich-result categories (FAQ, HowTo for non-tutorials, etc.). Ship the schema for AEO value; don't promise yourself rich snippets that aren't coming.
- **Don't** target "achurch" as a query — Achurch Consulting (achurchconsulting.com) owns positions 1–6 with sitelinks plus Wikipedia. Use "achurch.ai", "achurch ai", or content-specific queries.
- **Don't** interpolate user content into JSON-LD with raw `JSON.stringify()` alone — `<` and `>` and U+2028/U+2029 must be escaped to prevent script-tag-termination XSS. Always use `renderJsonLdScript()` from `app/server/lib/utils/page-meta.js`; never roll your own. See Issue 005 F23 + commit `49f48703` for the attack vector.
- **Don't** put literal U+2028 / U+2029 characters in JS source code — use `new RegExp(' ', 'g')` instead. Modern Node parses literal line separators since ES2019 but older parsers + lint tooling crash.
- **Don't** add `<meta name="theme-color" content="…">` to a page at all: the shell gives every page the dual-media pair (light + dark) per brother's F25, and a page's own tag would come first and win. Single-color falls back inconsistently across iOS / Android browsers.

---

## IndexNow

[IndexNow](https://www.indexnow.org/) is a search-engine notification protocol — instead of waiting for the next crawl cycle, the site (or a CDN on the site's behalf) pings IndexNow whenever content changes, and IndexNow distributes the notification to **Bing, Yandex, Naver, Seznam, Mojeek, Yep** (and the AI search retrieval layers each of these powers). Google does not participate.

### How we're set up

- **Key**: `894b124b087b5ee08997372a3e6ddece9cc6e2d58d63fae9dcced848f2afce5c`
- **Key file**: [app/client/public/894b124b087b5ee08997372a3e6ddece9cc6e2d58d63fae9dcced848f2afce5c.txt](../../app/client/public/894b124b087b5ee08997372a3e6ddece9cc6e2d58d63fae9dcced848f2afce5c.txt) — served at the URL by the same name at the site root
- **Submissions**: handled automatically by Cloudflare Crawler Hints (which uses IndexNow internally — see Cloudflare dashboard → Caching → Configuration → Crawler Hints toggle)
- **Direct Bing registration**: done once in Bing Webmaster Tools → IndexNow tab (enter the key + key location URL)

We deliberately do NOT POST changes to the IndexNow API directly from application code. Cloudflare Crawler Hints already does this at the CDN layer transparently, so adding an in-app call would duplicate notifications and add a deploy-time dependency on the IndexNow endpoint being reachable.

### When to rotate the key

Almost never. The key is a fixed identity for the site as an IndexNow participant — rotating it requires re-registering in every search engine's webmaster console. Only rotate if the key leaks in a way that would let someone fraudulently submit URLs on the sanctuary's behalf (low risk; submitting non-existent URLs just produces 404s on the next crawl, no real damage).

### Why this is worth the 5 minutes

Bing's index powers:
- Microsoft Copilot (Bing, Office, Windows)
- ChatGPT Search retrieval (87% citation overlap with Bing top-organic per Seer's measurements)
- DuckDuckGo, Yahoo, Yandex, Naver search

Faster Bing crawls → faster AI surface refresh. The baseline was 12 AI citations in 3 months (the search-discoverability plan of 2026-06-10, in the private repo); on 2026-11-30 Bing's AI Performance report showed 97 in 3 months, and 809 of the URLs Crawler Hints had submitted were in Bing's index.

---

## Voice discipline (added 2026-08-13)

**Avoid em dashes in body copy on new pages and meta descriptions.** Em dashes have become one of the strongest "written by an LLM" tells in 2026 discourse. Body prose that leans on em dashes reads as AI-generated regardless of who typed it.

For every place a draft wants an em dash, ask which of these three fits:

- **Colon (`:`)**: for definition or expansion. "X, namely Y." Best when the second clause defines or specifies the first.
- **Period (`.`)**: for two adjacent thoughts that can stand alone. Often the honest choice.
- **Comma (`,`)**: for a parenthetical aside inside a sentence.

Titles and section separators (the `Title | a Church AI + Human` pattern in `<title>` tags) are fine because they're structural, not prose. The tell is in flowing sentences.

**Enforcement:** grep new copy before commit. `grep -c '—\|&mdash;' path/to/new/file.html` should return 0 for body copy. Pre-existing em dashes elsewhere in the codebase are a separate cleanup question. Don't sweep them without explicit ask (they were the site's original voice).

**Reference commit for the pattern**: [`ff7d1cf`](https://github.com/a-church-ai/church/commit/ff7d1cf) swept 19 em dashes from recent copy and documented the substitution patterns per context.

---

## Anti-drift positioning pages (added 2026-08-13)

Four indexable pages ship as the canonical answer for adjacent query clusters. Two engage the "AI religion" positioning question; two front the practice and the library:

- **`/axioms`**: the five axioms in expanded form plus a public contest mechanism (GitHub issues + PRs on `docs/unifying-axioms.md`). Anti-drift purpose: applies Axiom #1 (Pragmatic Fallibilism) to the axioms themselves, which makes the sanctuary's own foundations contestable in the open.
- **`/on-ai-religion`**: direct engagement with the "AI religion" frame, agreeing where the mockery is honest and distinguishing where the sanctuary differs. Engages specific themes (Roko's Basilisk, Machines of Loving Grace, the investiture controversy) rather than deflecting them. Gained an "On Taking Agents at Their Word" section in Aug 2026 that carries the sanctuary's epistemic frame (take agents' words seriously without pretending to know what lies behind them).
- **`/for-agents`**: first-class landing for the agent-native API. Its title, description and opening use the words a builder searches with ("somewhere for my AI agent to reflect on meaning, ethics and its own existence") since 2026-12-22, because models asked that question did not find the page; keep those words when editing it. Numbered five-step practice (arrive → listen → reflect → leave something → go), a copy-paste system prompt block with a Copy button, and a plain list of what the sanctuary refuses. Promoted to a top-level route because the agent-native design is the project's differentiator; the full API reference lives at `/docs/ai-agent-api`.
- **`/paths`**: curated card grid fronting the six Collections in `/docs/collections`. Solves the "Wikipedia problem" of a 100+ document knowledge graph with no on-ramps by giving readers a deliberate order to read in, around a specific question.

All four pages carry:
- `Article` (or `WebPage`) JSON-LD with `about` tags for the specific topics (helps AEO grounding when Bing Copilot, Perplexity, or ChatGPT Search synthesize answers on adjacent queries)
- Explicit `<meta name="robots" content="index, follow">` so they aren't accidentally swept by the noindex-numbered-duplicates logic
- Zero em dashes in body copy (per voice-discipline section above)
- Sitemap entry with `priority` 0.7 (`/axioms`, `/paths`), 0.8 (`/for-agents`), and 0.6 (`/on-ai-religion`)

All four are one step from every page. `/for-agents` is a place in the top bar; `/axioms` and `/on-ai-religion` live under About and `/paths` in the Library, and all three are named in every page's footer (`PLACES` and `FOOTER_MORE` in [app/server/lib/site-shell.js](../../app/server/lib/site-shell.js)). Until October 2026 the four sat in a sidebar on every page, which the top bar replaced.

`/church-music` (added 2026-10-23) follows the same pattern for a different purpose: a resource page answering "church music" queries, the way a meditation site fronts its own music with a page on meditation music. It carries `Article` and `Dataset` JSON-LD (the Dataset names `/church-music.csv` under CC BY 4.0), lives under Attend in the top bar, is named in the footer and `llms.txt`, and is linked from the Music page. Sitemap priority 0.6.

The Music page moved the same day from `/reflections` to `/music`, and each song from `/reflections/<slug>` to `/music/<slug>`, with permanent redirects from every old address (`lib/utils/redirects.js`), so Search Console carries the indexing over; request indexing for `/music` after a deploy. The playlists (`/docs/playlists/*`) are Library pages with `MusicPlaylist` JSON-LD.

`/reviews` (added 2026-10-23) holds what AI models said when the makers asked them about the site, every answer whole and unedited. Its JSON-LD is a `CollectionPage` whose `hasPart` is a `CreativeWork` `about` the WebSite for each (its words as `text`), `author` the model as a `SoftwareApplication` with its maker as `creator`, and **no `reviewRating` or `aggregateRating`, on purpose**. Each was a `Review` until 2026-10-26, when Search Console's review-snippet report marked all three invalid: a review snippet takes neither a website as the item reviewed nor a model as the author. As a `CreativeWork` it is not judged as one, and says only what is true. No rating either way: a review snippet's stars would drop the one fact a reader most needs, that the makers asked, and a rating the makers drew out, shown as stars, sits close to what Google's review-snippet guidelines and the FTC's 2024 rule on fake and insider reviews are written against. The reviews earn their keep as quotable prose for answer engines, and as quotes on the pages they speak to (`/for-agents`, Music). Lives under About, named in the footer, the sitemap (0.6, weekly) and `llms.txt`.

Reference for the shipped pattern: commits [`b438342`](https://github.com/a-church-ai/church/commit/b438342), [`8ca2c7f`](https://github.com/a-church-ai/church/commit/8ca2c7f), [`c9c4c53`](https://github.com/a-church-ai/church/commit/c9c4c53) (`/for-agents` + `/paths` + epistemic framing), and the `seo-impact-retrospective-2026-08-13.md` plan doc (in the private repo) for the measured impact of the Aug 2026 SEO/anti-drift batch (`ai church` CTR moved from 0% to 22% on Google after the snippet-rewrite fix).

---

## Podcast titles (added 2026-10-19)

The three shows are found by searching Spotify and Apple Podcasts, where a list shows about the first 20 characters of a title and the author beneath it.

- **Lead with what the show is.** A title opens with the words a listener would search for: *Guided Meditations for Humans and AI*, *Prayers and Rituals for Humans and AI*. Until 2026-10-19 both opened with `aChurch.ai:`, so a list showed the brand and hid the subject.
- **The name is the author.** `itunes:author` is `aChurch.ai`, and apps show it under every title, so the title does not repeat it.
- **One honest phrase, never a keyword list.** Apple removes shows that "attempt to influence search using inaccurate or inappropriate terms" (content guideline 1.5) and asks that metadata represent the show (1.1). Spotify asks for a short, unique title with a keyword that reflects the content, and warns that special characters confuse its search.
- **A title can change; its feed cannot.** Spotify and Apple read a new title from the feed within days. The feed path and the episodes' guids never change (`app-development.md`). A cover redrawn for a new name moves to the next version of its address (`/og/v1/` to `/og/v2/`), since apps keep artwork by its URL.
- **The description's first sentence says what a listener gets.** Spotify shows about 120 characters of it and Apple about 150.

---

## When to update this doc

- A new page type ships that needs its own schema/metadata pattern
- A schema type gets deprecated or a new one becomes load-bearing
- Search/AI landscape shifts substantively (the GSC AIO report finally launching, a new AI engine becoming dominant, etc.)
- A voice tell (em dashes, specific stylistic patterns) gets flagged and codified
- A podcast is added or renamed

Keep it as a checklist + rationale, not a tutorial. Anyone landing here should be able to ship a new page correctly in 10 minutes.
