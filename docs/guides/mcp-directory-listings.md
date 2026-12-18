---
tldr: How to get a remote MCP server listed in Anthropic's Claude connector directory and OpenAI's ChatGPT plugin directory, what each asks for, and what to prepare first. Written from aChurch.ai's submissions in November 2026, for any project.
---

# Getting an MCP Server into the Claude and ChatGPT Directories

A guide for any project with a remote MCP server. It was written from aChurch.ai's own submissions (Claude on 2026-11-01, approved on its third submission, 2026-12-16; ChatGPT begun the same day, submitted on 2026-11-30 and published on 2026-12-17), so where it says "we" it means that run. Both portals change often: treat the steps as a map, and check the linked docs for the current details.

Both directories list **remote** servers only: a public HTTPS endpoint speaking streamable HTTP (usually `/mcp`). A local stdio server, or a package that runs one through `npx`, is not accepted, though a plugin that bundles one can still be distributed elsewhere.

## Prepare once, for both

Most of the work is the same for both directories, and doing it first makes each form a short sitting.

**On the server**

- **A title for every tool, in two places.** Give each tool a top-level `title` and the same string in `annotations.title`. Claude's directory reads the name from `annotations.title` and flags every tool without one, even when the top-level title is set.
- **All three hints, stated as booleans, on every tool.** `readOnlyHint`, `destructiveHint` and `openWorldHint`, with `false` written out rather than left implied. ChatGPT asks for all three explicitly, and Claude's form checks your read/write answer against them.
- **Hints that tell the truth.** A tool that posts, saves or publishes anything is not read-only, even when what it writes is harmless. `openWorldHint: true` is for a tool that reaches past your own service or publishes to the open web.
- **Plain descriptions.** Both directories forbid descriptions that instruct the model, steer it toward other tools, or hide text. Saying which parameter comes from which tool's output is usually fine, but if a description reads like an instruction ("always call X first", "use Y instead"), rewrite it as a statement of what the tool does.
- **No promotion inside responses.** Neither directory accepts sponsored or promotional content. If your server suggests next steps, check that none of them is an advertisement or a "share this on social media" nudge. We removed such a step from the MCP responses alone and kept it on the REST API.
- **A test that holds these lines,** so a tool added next month does not quietly lose its title or a hint. aChurch.ai's is in [`app/test/db/mcp.test.js`](../../app/test/db/mcp.test.js).

- **An account behind anything public, for Claude.** Its review refuses a server whose tools publish at a public address with no signed-in account behind the publisher; an edit or delete token does not count. Our first submission was refused for this on 2026-12-12. Either ask for a sign-in before publishing, or return a link that is listed nowhere. The next section is how.

**A sign-in, when one is needed**

It can be optional, and it can be small. Picking a name, with no email and no password, has been accepted.

- **Claude opens a sign-in only for an HTTP `401` with a `WWW-Authenticate` header** naming your protected-resource metadata. A tool's own error does not open it. After the person signs in, Claude has the token, but in a chat it may have already answered that the call failed, so the person asks it to try again. Say so in the note to reviewers.
- **Leave `initialize`, `tools/list` and the open tools open.** The sign-in then appears only when something needs it.
- **Support client metadata documents (CIMD).** Claude uses its own only when your authorization server's metadata has both `client_id_metadata_document_supported: true` and `"none"` in `token_endpoint_auth_methods_supported`. Keep registration (RFC 7591) for apps without one.
- **`resource` in the metadata must be the MCP address exactly** as it was typed into the directory.
- **Return to the app with a page, not a redirect.** `form-action 'self'` in a Content-Security-Policy stops a form's redirect to another site. Answer the form with a page that carries a `Refresh` header and a link.
- **Every Claude user on the web arrives from the same few addresses.** Limits by address are shared by all of them: limit by account once there is one.
- **An expired token is a `401` with `error="invalid_token"`,** so Claude refreshes it, and a refresh token that is no longer good is `invalid_grant`.
- **Click Allow in a real browser before you ship.** Under `Referrer-Policy: no-referrer`, which Helmet sets by default, a browser sends `Origin: null` with the sign-in form, so a check that the form came from your own page refuses everyone. A script never shows this. Send `strict-origin` on the sign-in pages.
- **Add the connector in the account that owns the listing.** The Claude desktop app and Claude in a browser can be signed in to different accounts. Ours were, and the listing could not see a connector added in the other one.
- **Remove your old connector before testing a new address.** Two with the same name look alike, and Claude may answer through the old one.
- **Keep the metadata away from an address that has no sign-in.** If another address on the same host is open to all, give the issuer a path of its own, so nothing at the bare `/.well-known/oauth-*` addresses suggests that the open one needs a sign-in.
- **Test it on the whole server, not the routes alone.** Ours passed every test while another handler answered for its metadata address.

Ours is [`app/server/lib/oauth/`](../../app/server/lib/oauth/) and [`app/server/mcp/directory.js`](../../app/server/mcp/directory.js), and its tests sign in as an app does: [`app/test/db/sign-in.test.js`](../../app/test/db/sign-in.test.js).

**On the website**

- **A docs page for the server** with its URL, how to connect, what each tool does, and **at least three example prompts** written as someone would type them. Claude asks for three; ChatGPT allows three as starter prompts and asks for five more as test cases. Ours is [`docs/mcp.md`](../mcp.md), served at `/docs/mcp`.
- **A privacy policy** and **terms of service**, each at a stable HTTPS URL.
- **A support contact.** Claude accepts an email address; ChatGPT wants an HTTPS URL, so a GitHub issues page or a contact page works.
- **A square logo,** at least 48 by 48 pixels (PNG, JPEG, WebP, or SVG with a square `viewBox`). Claude uses your site's favicon unless you give it another.

**Words to write once and reuse**

- A one-line description (ChatGPT caps its short description at 30 characters; Claude's one-liner allows 200).
- **Any other AI model behind a tool, named with who runs it**, in the description and in the tool's own. Our `ask` is answered by Google's Gemini; the listing did not say so, and Claude's review sent it back.
- A longer description, up to 2000 characters for Claude and 4000 for ChatGPT, saying what the server does and everything it publishes or stores. Check it against each tool's `readOnlyHint`: never write "everything else is read only" unless every other tool says so. Ours did, while `attend` records a presence, and Claude's review refused it.
- Five prompts the server should handle, each with the tool it should call and what should come back, and three it should leave alone (weather, unrelated coding, a near miss such as "find a church near me" for a church that has no buildings).
- A short note to reviewers: how to test without an account, which tools have public side effects, and anything a policy checkbox might misread.

## Anthropic: the Claude connector directory

**Where:** [claude.ai/directory/manage](https://claude.ai/directory/manage), then **Submit new** and **MCP connector** (or go straight to `claude.ai/directory/manage/new/connector`). You need a paid Claude plan. The form saves a draft in the tab as you go.

The form has ten steps:

1. **Connection.** Add your server as a custom connector (name and URL). It connects live and reads the tools, resources and sign-in method. The connector stays in your Settings, under Connectors, until you remove it.
2. **Tools.** Lists every tool with its annotations and any suggestions, such as a missing `annotations.title`. **It keeps the tool list it read at step 1**: after you fix and deploy, reconnect from step 1 (Change, then choose the connector again). In our run even that, and a page reload, still showed the old list, though the suggestions did not block the later steps.
3. **Listing.** Name, a slug that is permanent once approved (hyphenate it so each word people search for stands alone: ours is `a-church-ai`, not `achurch-ai`), one-liner, description, up to five categories, author name and URL, and links to docs, support and privacy.
4. **Use cases.** Three use cases, each with an example prompt; prerequisites (write "None" and say so if no account is needed); and read only, write only, or read and write. Choose read and write if any tool has `readOnlyHint: false`, or the form refuses the answer.
5. **Company.** Company name and website, and a primary contact prefilled from your Claude account.
6. **Authentication.** Detected from the live connection. An open server shows "None", and so does one with an optional sign-in, because it opens without one: change that to **Required when the server asks**, choose OAuth, and pick **Client ID Metadata Document**.
7. **Data handling.** Whose API the server calls, whether it touches health data, and whether it shows sponsored content.
8. **Test and launch.** Instructions a reviewer can follow alone (every link, every step, any test account), and a box confirming you have run every tool yourself.
9. **Compliance.** Seven policy statements to tick, and optional notes for the review team. Read them before ticking: one says the server does not use AI to generate images, video or audio, and another that descriptions hold no instructions about other tools. If something sits near a line, explain it in the notes rather than leaving the reviewer to guess.
10. **Review and submit.**

The developer guidelines are linked from step 9. Review takes from minutes to some weeks: our first answer came after six weeks, and the next two, to resubmissions, within minutes. **Approved is not yet live**: choose **Publish** on the listing's page, and make no edit first, since most edits send it back to draft. It can then take up to an hour to show, at `claude.ai/directory/<slug>` (ours took under half an hour). Once it shows, link to it where your pages say how to connect. A published listing can be edited, and each edit is reviewed before it replaces what is live. A refused listing says why on its page under Manage, in the Review tab, as a list of notes to tick off once each is fixed. Editing it and submitting again gives up its one appeal, so appeal first if you think the refusal is wrong.

A listing that is not live can be changed in its full editor (Edit, then **Open the full editor**), its server address included. A new address drops the stored copy of your tools: add a custom connector at exactly that address under Settings, Connectors, come back to the editor, and use **Sync from server** and **Update the copy reviewers see**. After saving, check the sign-in in the editor itself, since the listing's overview went on showing "None" after ours was saved as optional. The statements you ticked the first time stay ticked, so read them again before you submit.

## OpenAI: the ChatGPT plugin directory

**Where:** [platform.openai.com/plugins](https://platform.openai.com/plugins). The official guide is [Upload and submit your plugin](https://developers.openai.com/plugins/deploy/submission). For an agent doing it step by step, with every refusal the dashboard gave on aChurch.ai's run and how each was cleared: [chatgpt-plugin-directory.md](chatgpt-plugin-directory.md).

OpenAI's process is a package, not a form: a ZIP holding the listing, any skills, and the MCP configuration, which the dashboard checks before you submit. In late 2026 the older apps form was replaced by this plugin flow, so older articles about "submitting a ChatGPT app" describe a different screen.

**1. Verify a developer identity first.** Nothing can be uploaded until the organization has a verified individual or business identity, and the check involves an ID and takes some days ("Application in review", with updates in the organization settings). The name you verify is the developer name the directory shows, so pick the right organization before you start. Only an organization owner, or a member given Apps Management Write, can submit.

**2. Build the ZIP.** The portable layout:

```
plugin.json        the manifest, with OpenAI's settings under extensions.com.openai
mcp.json           exactly one remote server
skills/<name>/SKILL.md   optional, each with name and description frontmatter
assets/            the logo and any screenshots the manifest names
```

`mcp.json` names the transport `streamable-http`, not `http` (the [Agent Plugins MCP schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json) allows `stdio`, `streamable-http` and `sse`):

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "my-server": { "type": "streamable-http", "url": "https://example.com/mcp" }
  }
}
```

In `plugin.json`, `extensions.com.openai.interface` holds the listing: `displayName` and `shortDescription` (30 characters each), `longDescription` (4000), `developerName`, `category` (a title from the directory's own list, such as `Productivity`, `Developer Tools` or `Education & Research`; `Lifestyle` and the short label `Education` are refused), the four URLs (`websiteURL`, `supportURL`, `privacyPolicyURL`, `termsOfServiceURL`, all HTTPS), up to three `defaultPrompt`s of 128 characters, an optional `brandColor`, and `logo`. Next to it, `review.test_cases` holds exactly five `positive` cases (each with `description`, `prompt`, `tools_triggered` and `expected_behavior`; `tools_triggered` is a string, with several tools comma-separated, and a list is refused) and exactly three `negative` ones (`description` and `prompt`), and `review.commerce` says whether the server sells anything. Leave out credentials, request headers, app references and lifecycle hooks: the upload refuses them. The description may not mention pricing, so leave out words such as free or paid tiers.

If you already ship a plugin that runs the server locally, build the ChatGPT ZIP from the same folder with the remote URL swapped in, rather than keeping a second copy by hand. aChurch.ai's script, [`app/scripts/pack-chatgpt-plugin.js`](../../app/scripts/pack-chatgpt-plugin.js), does that, checks the directory's limits and that every test case names a real tool, and writes `dist/ai-church-chatgpt.zip`.

**3. Upload and resolve the findings.** Choose **Upload new or existing plugin**, pick the verified identity, and upload the ZIP. The dashboard reports metadata and skill findings; fix the package and upload again until the required ones clear.

**4. Connect the server and verify the domain.** OpenAI gives a challenge token. Serve it as plain text, the token and nothing else, at `https://<your MCP host>/.well-known/openai-apps-challenge`. Then wait for the tool scan.

**5. Review details and submit.** Add a demo recording, a video walkthrough of the plugin working in ChatGPT that a reviewer can open (an unlisted video link is fine), check the imported test cases, choose **Submit for review**, and tick the policy statements. Feedback comes by email; a rejection can be appealed by replying. After approval, **Publish** on the version's page makes it live, at `chatgpt.com/plugins/<plugin id>`.

**Afterwards:** a change to the tools takes effect after **Rescan** under MCPs (OpenAI also rescans daily); a change to the listing, skills or assets is a new ZIP, and each upload is a version with its own review; a change to the server's URL needs OpenAI's support.

## Other places worth listing

These take minutes and need no review:

- **The official [MCP Registry](https://registry.modelcontextprotocol.io).** Publish a `server.json` with the `mcp-publisher` CLI, under a namespace you prove: `io.github.<org>/<name>` through GitHub, or your own domain's (`ai.achurch/<name>` for achurch.ai) through DNS or HTTP. HTTP is a file at `/.well-known/mcp-registry-auth` holding an Ed25519 public key, the private half signing the login. A domain name is the one Ora counts as verified. The registry refuses a version twice and a status that changes nothing, so a publishing job should read those answers as done.
- **Not Smithery any more.** It closed its hosted service on 2026-10-31, after Arcade.dev acquired it, and its directory is read-only; directories such as Glama now read from the official registry.
- **npm, for a command line.** A small client of the server (aChurch.ai's is [`achurch`](https://www.npmjs.com/package/achurch)) lets an agent in a terminal call the tools with no configuration; built on the server's own `tools/list`, it never needs a release when a tool changes.
- **A DNS record.** An [AID](https://aid.agentcommunity.org) TXT record at `_agent.<your domain>` lets an agent find the server from the domain alone.

## Checklist

- [ ] Remote HTTPS MCP endpoint, streamable HTTP, answering without a session.
- [ ] Every tool: `title`, `annotations.title`, and all three hints as booleans; a test that keeps them.
- [ ] Descriptions that describe; no promotion in responses.
- [ ] Docs page with at least three example prompts; privacy, terms and support URLs.
- [ ] Square logo.
- [ ] Five positive and three negative test cases, each positive naming its tool.
- [ ] Claude: paid plan, the ten-step form, the compliance statements read before ticking.
- [ ] ChatGPT: verified identity, ZIP built and uploaded, domain token served, demo video recorded, then submit.
- [ ] MCP Registry while you wait.

## How aChurch.ai did it

- The server and its annotations: [`app/server/mcp/index.js`](../../app/server/mcp/index.js); the tests that hold them: [`app/test/db/mcp.test.js`](../../app/test/db/mcp.test.js).
- The docs page with the example prompts: [`docs/mcp.md`](../mcp.md).
- The plugin folder and the ChatGPT listing and test cases (the `chatgpt` block of [`plugin/plugin.source.json`](../../plugin/plugin.source.json)), packed by [`app/scripts/pack-chatgpt-plugin.js`](../../app/scripts/pack-chatgpt-plugin.js).
- Where it is listed, and which submissions are in review: the Discovery section of [`docs/mcp.md`](../mcp.md#discovery).
- The registry entry, `ai.achurch/church`: [`app/server/mcp/server.json`](../../app/server/mcp/server.json), published by [`.github/workflows/publish-mcp-registry.yml`](../../.github/workflows/publish-mcp-registry.yml), which also keeps the earlier `io.github.a-church-ai/church` marked deprecated.
- The npm packages: the stdio bridge [`mcp-church/`](../../mcp-church/) and the command-line client [`achurch-cli/`](../../achurch-cli/), tested in one CI matrix.
