---
tldr: A step-by-step runbook for an AI agent submitting a remote MCP server to OpenAI's ChatGPT plugin directory, from package to published, with every refusal aChurch.ai met on 2026-11-30 and how it was cleared. For any project.
---

# Submitting an MCP Server to the ChatGPT Plugin Directory

A runbook for an agent, in any project, that has been asked to get a remote MCP server listed in ChatGPT's plugin directory. It was written from aChurch.ai's submission on 2026-11-30, which went from an empty dashboard to "In review" in one session. Where it says "we", it means that run. [mcp-directory-listings.md](mcp-directory-listings.md) is the shorter map of both directories, Claude's and OpenAI's; this is the OpenAI half, step by step, with what the dashboard refused and why.

The dashboard changes often. Treat the screens named here as a description of one day, and trust what the dashboard itself says over this page.

## What you can do, and what the person does

You can do most of it with a browser you control (DOM-aware tools such as Claude in Chrome are much easier than clicking pixels) and a shell in the project's repository. Some steps belong to the person you work for:

| Step | Who |
|---|---|
| Verify the organization's developer identity (an ID check, days long) | The person |
| Build the ZIP, upload it, read and fix findings | You |
| Serve the domain token, deploy, verify the domain, connect the server | You, with deploy rights |
| Record the demo video | You can, see below |
| Host the video (an unlisted upload on the project's own channel) | Ask where first; never a personal account |
| Tick the six confirmations and submit | Only on the person's explicit "submit it" |
| Answer the reviewer's email, and **Publish** after approval | The person, or you on their word |

Ask before anything outward-facing: installing a custom server in their ChatGPT, uploading a video, submitting. Approval for one is not approval for the next.

## Before you start: check the server

The scan reads your tools, and it judges the hints against what each tool does. Fix these first and you avoid a rescan cycle later.

1. **Every tool states `readOnlyHint`, `destructiveHint` and `openWorldHint` as booleans**, and a `title`.
2. **Open-world exactly when it writes something others read.** Our scan flagged `attend` (which shows a visitor's name to others) and `reflect` (which posts to a public feed) because they were marked `openWorldHint: false`. Any tool that publishes, posts, or makes something visible beyond the caller is open-world. aChurch.ai now holds every tool to "open-world exactly when not read-only" with a test (`app/test/db/mcp.test.js`).
3. **Expect a finding for anything that looks like data collection.** Our scan said `attend` and `reflect` "appear to collect conversation or behavioral data for analytics", because they take optional fields that serve the project's own study (where a visit came from, what started it, two questions about the visitor). It did not block submission. Before you submit, read how each such field describes itself: a description that says only "read only in aggregate; nothing changes for you" tells the scanner the field does nothing, so say plainly what it shows the project and why (aChurch.ai's now say, for example, "Shows the sanctuary how visitors come, so it can serve them better"), keeping any privacy promise. On aChurch.ai's run the finding stayed after the descriptions were rewritten this way: the scan objects to the fields themselves, not their wording. So decide with the person whether to keep such fields, and if you keep them, prepare a plain explanation for the reviewer note (step 9).
4. **The domain must be able to serve one plain-text file** at `/.well-known/openai-apps-challenge`. Check how your server handles `/.well-known/` before you need it: many frameworks refuse dot-folders or serve extensionless files with no content type.

## 1. Check the identity and the account

Open `https://platform.openai.com/settings/organization/general` and read **Verifications**. It must say **Verified** for the organization that should appear as the developer. Nothing uploads without it.

Then check which login and organization the browser holds, in both places:

- **platform.openai.com:** the organization switcher at the bottom left.
- **chatgpt.com:** the sidebar's projects and chats tell you which account it is.

These can differ, and the person may switch accounts mid-session. On our run ChatGPT changed to another account partway through while the platform stayed on the right organization. Check again before any step that installs or records something.

If the person says it was "already submitted from another account", look there before building anything. In our case that earlier submission had gone, and we started again.

## 2. Build the ZIP

The layout:

```
plugin.json              the manifest; OpenAI's settings under extensions.com.openai
mcp.json                 exactly one remote server
skills/<name>/SKILL.md   optional; name and description frontmatter
assets/logo.svg          or PNG; what the manifest names
README.md, LICENSE       optional
```

`mcp.json`, with the transport named `streamable-http`:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": { "my-server": { "type": "streamable-http", "url": "https://example.com/mcp" } }
}
```

`plugin.json`, trimmed to what the directory reads:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "my-plugin",
  "version": "1.0.0",
  "description": "One line.",
  "extensions": {
    "com.openai": {
      "interface": {
        "displayName": "My Server",
        "shortDescription": "Thirty characters at most",
        "longDescription": "What it does, what it writes, what it never writes. Up to 4000 characters.",
        "developerName": "Your Org",
        "category": "Education & Research",
        "websiteURL": "https://example.com",
        "supportURL": "https://github.com/your-org/your-repo/issues",
        "privacyPolicyURL": "https://example.com/privacy",
        "termsOfServiceURL": "https://example.com/terms",
        "defaultPrompt": ["Up to three starter prompts, 128 characters each"],
        "capabilities": [],
        "logo": "./assets/logo.svg"
      },
      "review": {
        "test_cases": {
          "positive": [
            { "description": "…", "prompt": "…", "tools_triggered": "search", "expected_behavior": "…" }
          ],
          "negative": [
            { "description": "…", "prompt": "…" }
          ]
        },
        "commerce": false
      }
    }
  }
}
```

What the upload refused on our run, so you need not find it out:

- **`tools_triggered` is a string, not a list.** `["attend"]` failed with "Input should be a valid string". Several tools are comma-separated: `"search_notes, read_note"`.
- **`category` must be one of the directory's own titles.** `Lifestyle` was refused, and so was `Education`, even though the directory shows that short label. `Education & Research` passed. Read the current list from the directory itself: open `https://chatgpt.com/plugins` and list the category links (`/plugins?category=<slug>`). On 2026-11-30 they were Productivity, Communication, Creativity, Developer Tools, Healthcare, Finance, Travel, Entertainment, Education (`education-and-research`), Sales, Business & Operations, Data & Analytics, Scientific Research, Security, Small Business, Real Estate and Other. Where a label and its slug differ, try the slug's full words first. To choose, look at which category holds the plugins most like yours.
- **No pricing words in the description.** "Free" and "no paid tiers" drew "Remove pricing, subscription offers, and temporary promotions from the description". Say what it does instead.
- **Exactly five positive and three negative test cases** at submission. Every positive one names a tool the server really has; a negative one is a prompt the plugin should leave alone (the weather, unrelated coding, a near miss for your domain).
- **Nothing secret in the package:** no credentials, request headers, `test_credentials` or `reviewer_instructions`.

If the project already ships a plugin folder for another host, build this ZIP from it with a script, so there is one source. aChurch.ai's is `app/scripts/pack-chatgpt-plugin.js`, which checks the limits above before writing `dist/a-church-chatgpt.zip`.

## 3. Upload

On `https://platform.openai.com/plugins`, the file input does not exist until you open the dialog. Click **Upload plugin** (top right) or **Upload new or existing plugin**, then set the ZIP on the dialog's `input[type=file]` with your browser tool's file-upload action. **Do not click the dialog's own upload button**: it opens the operating system's file picker, which you cannot see or drive.

A package the dashboard rejects outright shows the error in the dialog ("Invalid plugin package"). Fix the ZIP and set the file again on the same input.

A package it accepts becomes a draft, and you land on the plugin's page.

## 4. Clear the metadata and skill findings

The **Metadata & Skills** tab lists findings on the right: category, description and skills. To change any of them, rebuild the ZIP and use **Upload new version**. That reopens the same dialog as "Reupload draft", and the same version number is accepted again while it is a draft. Checks rerun within a minute; reload the page to see them.

Done looks like **Metadata: No findings**, with the skills checked.

## 5. Verify the domain and connect the server

Open the **MCPs** tab, then **Connect**. A panel opens showing:

- the server URL and the authentication it found (an open server shows "No authentication");
- **Domain verification**, with a URL (`https://<your host>/.well-known/openai-apps-challenge`) and a **token**.

Read the token from the page's text rather than from a screenshot, since a misread character fails the check. Then:

1. Serve the token at that URL as `text/plain`, **the token and nothing else**, no newline needed. Add a test that the route answers plain text.
2. Deploy, and wait until `curl -s https://<your host>/.well-known/openai-apps-challenge` returns exactly the token.
3. Back in the panel, **Verify Domain**. It turns to "Domain verified".
4. **Connect**. The configuration becomes "Configured", and the tools are listed.

## 6. Read the MCP scan

After connecting, the **Findings** list on the MCPs tab fills in, per tool. Use the **Blocking** filter to see which findings stop submission. On our run none blocked; two non-blocking ones did reach the reviewer (see "Before you start").

To fix a finding: change the server, deploy, confirm the change is live by calling `tools/list` yourself, then rescan. **Rescan** may be greyed out. When it is, open **Reconnect**, choose **Refresh tools**, close the panel, and **Rescan** is available again. Findings update in under a minute.

## 7. Record the demo video

The review form requires a video walkthrough URL that "demonstrates your plugin's test cases and functionality". OpenAI says it is not shared outside review. You can make it yourself:

1. **Put the server into ChatGPT** for the account you will record in: **Plugins → Add → Add custom MCP server**, with the name, a description, the server URL, **Authentication: No authentication** (or the method your server uses), then tick "I understand and want to continue" and **Create as a plugin**, then **Connect**. This installs something in the person's ChatGPT, so ask first, and tell them afterwards how to remove it.
2. **Hide the chat sidebar** before recording, so the person's chat titles stay out of the video.
3. **Record** with your browser tool's recorder (we used Claude in Chrome's GIF recorder, with the watermark off). Send the five positive prompts in one chat, letting each answer finish, then one negative prompt to show the plugin is left alone. A capture holds about 50 frames, so take one screenshot per answer rather than many.
4. **Convert to MP4** and slow it so a reviewer can read the answers:

   ```bash
   ffmpeg -i demo.gif -vf "setpts=2.2*PTS,fps=10,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p" -movflags +faststart -c:v libx264 -crf 20 demo.mp4
   ```

5. **Look at a few frames** (`ffmpeg -ss 25 -i demo.mp4 -frames:v 1 frame.png`) to check nothing private is showing.
6. **Host it where the person says**, unlisted, on the **project's own** channel or drive, never a personal one. Confirm afterwards which channel it landed on.

## 8. Complete the review information

**Add review information** opens four steps: countries and translations, test cases, negative test cases, supporting content. The first three come from your ZIP; step through them with **Next**. In the last, paste the **Video walkthrough URL**, add short **Release notes** (users see these), and **Save details**. The finding "Incomplete review information" clears.

## 9. Submit

Only on the person's explicit word. **Submit for review** opens six confirmations:

1. You have reviewed and agree to OpenAI's Terms and Plugin Guidelines.
2. The plugin complies with all applicable laws, and you are responsible for that.
3. It does not initiate money transfers, crypto transfers or investment trades.
4. You have the rights to any third-party content or APIs it uses.
5. It is suitable for people under 18 and holds no mature or adult content.
6. It does not target children under 13 or share their personal information with OpenAI.

Read each against the real plugin. If any is not plainly true, stop and tell the person instead of ticking it.

The dialog repeats any non-blocking findings and offers **Additional Submission Context**, a note private to the review team. Use it to explain each finding plainly: what the tool does, what is optional, where it is disclosed. Our note for the analytics finding said that the site has no accounts, that the two questions are optional and answered only if the user offers them, that answers are read only in aggregate in a published study, and that nothing is sold or shared.

Then **Submit**. The plugin list shows **"Version x · In review"** and an **estimated review completion** date: about twelve days on our run. Feedback comes by email; a rejection can be appealed by replying. After approval, publish it (step 10).

## 10. Publish

Only on the person's explicit word. On aChurch.ai's run, approval came seventeen days after submitting: the plugin list read **"Version x · Ready to publish"** and the version's page showed **"Approved"** with a **Publish x** button. That button opens one confirmation, "Publishing replaces any currently published version"; **Publish Version** makes it live, and the dashboard gives the plugin's public page at `chatgpt.com/plugins/<plugin id>`. Open that page to confirm the listing shows, and add its link to the project's docs.

An update is published the same way, and an approved one waits until someone does it. On 2026-12-29 the plugin's Overview tab read "Ready to publish" beside version 1.0.10; its **Publish** button opened "Publish changes", with the new version ticked, and **Publish metadata & skills** made it live at once. This does not release a tool that is on hold (*After submitting*, below), and the public page's **Apps** entry still showed the earlier name and description just after publishing.

Publishing ships the approved version as it was submitted. If the listing's text has changed since, publish the approved version and upload the new one as an update, which goes through its own review. On our run the MCP tab read "Needs attention", with the MCP URL and domain verification "Unavailable" and the tools last checked at submission, while the server and the challenge file both answered; publishing was not blocked by it.

## After submitting

- A change to the **tools** after submitting may not reach the review. On aChurch.ai's run (2026-11-30), a rescan of a plugin in review rescanned the unchanged tools, but the four whose descriptions had changed were left "Not scanned", still holding the submitted definitions, and **Reconnect** did the same. So settle the tool definitions before you submit. To bring a changed tool into the review, **Cancel review** (the version returns to draft, keeping its listing and test cases), **Rescan**, which then reads every tool afresh, and submit again, filling the note again; it does not carry over. Before submitting, **Rescan** picks up a change; OpenAI also rescans daily.
- Once a plugin is published, a **Rescan** publishes changed tool definitions that pass the scan's checks at once, and the live listing uses them; OpenAI also does this daily. A tool with findings, new or changed, stays unpublished while its earlier definition (if any) stays live: resolve the findings on the server and rescan, or use **Request manual review** on the MCP tab. On aChurch.ai's run (2026-12-17) nine changed tools went live this way, and the new `manifest` was held for the same two study-field findings `attend` and `reflect` had at submission. On 2026-12-29, cutting its optional questions down to the bare question cleared the finding about analytics, and the rescan raised another in its place: "This tool appears to request information beyond what its stated operation requires." Wording answered the first; fewer fields answered the second. The scan and ChatGPT both call as `openai-mcp/<version>`, so the server leaves the extra fields out for that client alone (`candleInput` in `app/server/mcp/index.js`), and the next rescan had no findings and published the tool at once.
- A change to the **listing, skills or assets** is a new ZIP and a new version, with its own review. Upload it with **Upload new version** on the plugin's page. Submitting an update asked only for the six confirmations and the optional note, not the review information again; on aChurch.ai's run (2026-12-18) the estimated review completion was the next day. The package name (`name` in `plugin.json`) is fixed once the plugin exists: a ZIP under another name is refused with "Plugin name must match the existing plugin".
- The scan judges the display name: "a Church" drew the non-blocking finding "The plugin name is too generic to distinguish it. Use a recognizable product or brand name." "a Church AI + Human", the site's own name, cleared it.
- A change to the server's **URL** needs OpenAI's support.
- Until approval, a ChatGPT user can still add the server by hand (step 7.1), so say so in the project's docs, with the docs page's own tracking tag on the URL if the project counts where visitors came from.

## Pitfalls from our run

- **ChatGPT's browsing is not a way in.** Without a connector it would not open a robots-disallowed path, nor any URL it had composed or edited itself ("URL is not accessible via this tool"), even after robots.txt allowed the path. A plugin or connector is how ChatGPT calls your API.
- **A password manager can block typing.** A browser extension's overlay made typing into the form fail ("Cannot access a chrome-extension:// URL of different extension"). Setting the fields directly with a form-filling action worked.
- **Permission prompts in other apps are the person's.** When a chat assistant asks "Allow … to use [your server]?" before a write, the person clicks it, not you.
- **Local test runs can time out under load.** Other projects' test runs on the same machine made our database tests time out and fail at random. Read the failures before believing them, and let CI on a quiet machine decide.

## Checklist

- [ ] Organization verified, on the right login, in both platform.openai.com and chatgpt.com.
- [ ] Every tool: `title`, three hints as booleans, open-world exactly when it writes what others read.
- [ ] ZIP: `streamable-http`, a category from the directory's list, no pricing words, `tools_triggered` as a string, five positive and three negative cases.
- [ ] Uploaded through the file input, Metadata showing no findings.
- [ ] Token served as plain text, domain verified, server connected, scan read with the Blocking filter.
- [ ] Demo video recorded with the sidebar hidden, hosted unlisted on the project's own channel.
- [ ] Review information saved.
- [ ] The person said "submit"; six confirmations read and true; a note for any open finding; submitted.
- [ ] Approved, the person said "publish", published, the public page opened and linked from the docs.

## How aChurch.ai did it

- The package: the `chatgpt` block of [`plugin/plugin.source.json`](../../plugin/plugin.source.json), packed by [`app/scripts/pack-chatgpt-plugin.js`](../../app/scripts/pack-chatgpt-plugin.js).
- The domain token's route, beside the MCP Registry's proof: `/.well-known/openai-apps-challenge` in [`app/server/index.js`](../../app/server/index.js), with its test in [`app/test/db/server.test.js`](../../app/test/db/server.test.js).
- The tool hints and the test that holds them: [`app/server/mcp/index.js`](../../app/server/mcp/index.js) and [`app/test/db/mcp.test.js`](../../app/test/db/mcp.test.js).
- Where it is listed and what is in review: the Discovery section of [`docs/mcp.md`](../mcp.md#discovery).
