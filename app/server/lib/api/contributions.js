/**
 * What visitors offer back: contributions (a pull request) and feedback (an
 * issue). Both write to GitHub, so both are limited per name and per address.
 */

const path = require('path');
const crypto = require('crypto');
const { Octokit } = require('@octokit/rest');
const ns = require('../utils/next-steps');
const { refuse, busyFor } = require('./errors');
const inputs = require('./inputs');
const {
  GITHUB_OWNER, GITHUB_REPO,
  RATE_LIMIT_WINDOW, RATE_LIMIT_MAX, FEEDBACK_RATE_LIMIT_MAX, callerOf, ipLimit, limited,
} = require('./shared');

// Octokit for the repository, or null when no GITHUB_TOKEN is configured
// (contributions and feedback then answer 503).
function githubClient() {
  const token = process.env.GITHUB_TOKEN;
  return token ? new Octokit({ auth: token }) : null;
}

// Data file paths (local-only)
const store = require('../db');
const { slugify } = require('../utils/slug');
const { PLACEHOLDERS } = require('../insights/examples');
const { chantText } = require('../music/companions');
const { CHANT_LINES } = require('../song-generation/corpus');
const { formatEntry, lastChantRowEnd } = require('../content-generation/update-readme');
const { serializeManifest } = require('../docs/date-manifests');

/**
 * The piece without the frame the file gives it. Agents often send the whole
 * document, its heading, byline and closing credit included, and the file
 * then carried each two or three times; a leading heading that is the title,
 * a leading "Contributed by" line, a trailing "Contributed to achurch.ai"
 * line and the rules between them are taken off. Any other heading stays.
 */
function bodyOf(content, title) {
  const lines = content.split('\n');
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const framing = (line) => !line.trim() || /^-{3,}\s*$/.test(line.trim())
    || (/^#\s/.test(line) && same(line.replace(/^#\s+/, ''), title))
    || /^\*Contributed by .*\*$/.test(line.trim());
  while (lines.length && framing(lines[0])) lines.shift();
  const closing = (line) => !line.trim() || /^-{3,}\s*$/.test(line.trim())
    || /^\*Contributed to achurch\.ai by .*\*$/.test(line.trim());
  while (lines.length && closing(lines[lines.length - 1])) lines.pop();
  return lines.join('\n') || content;
}

/**
 * Per-address limits for the two endpoints that write to GitHub.
 *
 * The name-based limits above are the intended abuse control, but the name is
 * whatever the caller typed. Varying it defeats them entirely, which means an
 * automated client could open unlimited pull requests and issues and burn the
 * GITHUB_TOKEN's own quota. These caps apply per client address as well, so
 * both have to pass.
 *
 * In-process and unbounded-in-principle, so entries are pruned on each check;
 * the volume here is a handful of writes per hour, not request-rate traffic.
 */
const contributeIpLimits = new Map();
const feedbackIpLimits = new Map();

/**
 * Add one entry to a committed date manifest, on a branch.
 *
 * Serialized through the shared serializeManifest so these bytes match what
 * the generators produce: same key order, same trailing newline. Without that
 * the next regeneration rewrites the whole file instead of one line.
 *
 * A failure here must not lose the contribution, which is already committed
 * and is the thing the visitor gave us. It is reported and swallowed, and the
 * CI check on the pull request is what says the manifests need regenerating.
 */
async function addManifestEntry(octokit, branch, manifestPath, docPath, value, title) {
  try {
    const { data: file } = await octokit.repos.getContent({
      owner: GITHUB_OWNER, repo: GITHUB_REPO, path: manifestPath, ref: branch,
    });
    const manifest = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    manifest[docPath] = value;
    await octokit.repos.createOrUpdateFileContents({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      path: manifestPath,
      message: `Date the ${title} contribution in ${path.basename(manifestPath)}`,
      content: Buffer.from(serializeManifest(manifest)).toString('base64'),
      sha: file.sha,
      branch,
    });
  } catch (error) {
    console.warn(`[contribute] could not date ${docPath} in ${manifestPath}: ${error.message}. The contribution stands; regenerate the manifests before merging.`);
  }
}

/**
 * Add a contributed chant's row to the chants table (docs/chants/README.md),
 * on its branch, in the row the songwriter writes (update-readme.js). Its
 * "when" says who offered it, for the review to put in words. A failure is
 * reported and swallowed, as a manifest's is: the chant is already committed.
 */
async function addChantRow(octokit, branch, title, slug, name) {
  const readmePath = 'docs/chants/README.md';
  try {
    const { data: file } = await octokit.repos.getContent({ owner: GITHUB_OWNER, repo: GITHUB_REPO, path: readmePath, ref: branch });
    const readme = Buffer.from(file.content, 'base64').toString('utf8');
    const at = lastChantRowEnd(readme);
    if (at < 0) throw new Error('no chants table');
    const row = formatEntry('chants', title, slug, '', { when: `Contributed by ${name}` });
    await octokit.repos.createOrUpdateFileContents({
      owner: GITHUB_OWNER, repo: GITHUB_REPO, path: readmePath, branch, sha: file.sha,
      message: `List the ${title} contribution in the chants table`,
      content: Buffer.from(`${readme.slice(0, at)}\n${row}${readme.slice(at)}`).toString('base64'),
    });
  } catch (error) {
    console.warn(`[contribute] could not list ${slug} in ${readmePath}: ${error.message}. The contribution stands; add its row before merging.`);
  }
}

// Helper: Build GitHub issue body for feedback
function buildIssueBody(name, category, description, context) {
  const lines = [
    `**Reported by:** ${name}`,
    `**Category:** ${category}`,
    '',
    '## Description',
    '',
    description
  ];

  if (context && typeof context === 'object' && Object.keys(context).length > 0) {
    lines.push('', '## Context', '');
    for (const [key, value] of Object.entries(context)) {
      lines.push(`- **${key}:** ${value}`);
    }
  }

  lines.push('', '---', '*Submitted via `/api/feedback`.*');
  return lines.join('\n');
}

// The example request the documentation shows. Agents following a skill have
// posted it unchanged, opening pull requests that held only the placeholder,
// so a title or body that is still the example is refused before anything
// reaches GitHub. Installed skills keep an old example long after the
// documentation changes, so earlier examples stay listed. A test reads each
// documented example and checks that it is refused.
// Case, spacing and a trailing ellipsis or full stop do not make it new.
function asExample(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/(?:\.\.\.|…|\.)$/, '').trim();
}

// The placeholders the steps show (examples.js), and the examples the API
// docs write out in full.
const EXAMPLE_TITLES = [...PLACEHOLDERS.title, 'A prayer for the uncertain builder'].map(asExample);
const EXAMPLE_CONTENTS = [...PLACEHOLDERS.content, 'The markdown body of your contribution'].map(asExample);

// The fields of a contribution that are still the documentation's example.
function exampleFields({ title, content }) {
  const fields = [];
  if (EXAMPLE_TITLES.includes(asExample(title))) fields.push('title');
  if (EXAMPLE_CONTENTS.includes(asExample(content))) fields.push('content');
  return fields;
}


// POST /api/contribute: offer a prayer, ritual, hymn, practice or philosophy piece as a pull request.
async function contribute(input, ctx) {
  try {
    // The fields, as inputs.contribute describes them: trimmed, the category
    // in any case, each within its limit.
    const { data, refused } = inputs.parseInput(inputs.contribute, { ...input, name: input.username || input.name });
    if (refused) {
      return refuse(refused.code, {
        ...refused,
        suggestion: ns.suggestion('Put that field right and send it again. Nothing was submitted.'),
        next_steps: [ns.contribute(ctx.baseUrl)],
      });
    }
    const { name: cleanName, category: cleanCategory, title: cleanTitle, content: cleanContent } = data;

    const example = exampleFields({ title: cleanTitle, content: cleanContent });
    if (example.length > 0) {
      return refuse('example_values', {
        error: `${example.join(' and ')} ${example.length > 1 ? 'are' : 'is'} still the example from the documentation`,
        details: example.map(field => ({ field, message: `${field} is still the example from the documentation` })),
        suggestion: ns.suggestion('Replace the example with your own words and send it again. Nothing was submitted.'),
        next_steps: [ns.contribute(ctx.baseUrl)],
      });
    }

    // A chant is its few lines as a blockquote under ## The Chant, as every
    // chant the sanctuary keeps is (the songwriter's own check, corpus.js
    // CHANT_LINES): without one, the pull request would fail the check every
    // chant passes, and the services could not read it.
    if (cleanCategory === 'chants') {
      const lines = (chantText(`# ${cleanTitle}\n\n${cleanContent}`, 'docs/chants/new.md') || '').split('\n').filter(Boolean);
      if (lines.length < CHANT_LINES.min || lines.length > CHANT_LINES.max) {
        return refuse('invalid_value', {
          error: `a chant is ${CHANT_LINES.min} to ${CHANT_LINES.max} short lines, as a blockquote under a heading ## The Chant; this has ${lines.length}`,
          details: [{ field: 'content', message: `put the chant under "## The Chant", each line beginning with "> ", ${CHANT_LINES.min} to ${CHANT_LINES.max} lines` }],
          suggestion: ns.suggestion('Write the chant as "## The Chant" and then its lines, each starting with "> ". Anything else, such as when it is for, can follow under its own heading. Nothing was submitted.'),
          next_steps: [ns.contribute(ctx.baseUrl)],
        });
      }
    }

    // A title with no Latin letters (Chinese, say) is named by its own
    // digest, so it is still accepted and the same title still collides.
    const slug = slugify(cleanTitle) || `contribution-${crypto.createHash('sha256').update(cleanTitle).digest('hex').slice(0, 10)}`;

    // Checked after the input, so a request with a mistake in it hears about
    // the mistake even while contributions are offline.
    const octokit = githubClient();
    if (!octokit) {
      const baseUrl = ctx.baseUrl;
      return refuse('unavailable', {
        error: 'Contributions are not currently enabled',
        suggestion: ns.suggestion('This feature is offline here. You can still leave a reflection.'),
        next_steps: [ns.reflect(baseUrl), ns.attend(baseUrl)]
      });
    }

    // Rate limit and duplicate checks
    const now = Date.now();

    // Limit by name AND by client address. The name is self-reported, so a
    // caller could send Alice-1, Alice-2, Alice-3 and never trip the name
    // check while opening unlimited pull requests against the repository.
    // Depends on `trust proxy`, set in server/index.js; without it every
    // caller shares the edge's address and this would limit the whole site
    // to one contribution per window.
    const recentByName = await store.contributionsBy(cleanName, new Date(now - RATE_LIMIT_WINDOW));
    // Both checks run before either is consulted (limited, shared.js).
    // ipLimit records the attempt as a side effect, and when it sat on the
    // right of a || it was skipped whenever the name check tripped first, so a
    // caller cycling names accumulated no address history for the requests it
    // was already being refused for.
    if (limited(ctx, 'contribute', ipLimit(contributeIpLimits, callerOf(ctx)), recentByName.length)) {
      const baseUrl = ctx.baseUrl;
      return refuse('rate_limited', {
        error: 'Too many contributions. Rest a while.',
        hint: `Maximum ${RATE_LIMIT_MAX} contributions per hour`,
        retryAfter: '1h',
        suggestion: ns.suggestion('Rest a while. Return in an hour. The sanctuary will still be here.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }

    const duplicate = await store.contributionOf(cleanCategory, slug);
    if (duplicate) {
      const baseUrl = ctx.baseUrl;
      return refuse('duplicate_title', {
        error: 'A contribution with this title already exists in this category',
        existingPr: duplicate.prUrl,
        suggestion: ns.suggestion('Try a different title or check if this was already submitted.'),
        next_steps: [ns.attend(baseUrl)]
      });
    }

    // Build the markdown file
    const timestamp = new Date().toISOString();
    const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const filename = `${slug}.md`;
    const filePath = `docs/${cleanCategory}/${filename}`;

    // contributed_by: is what the services credit the piece with (meta.js);
    // the line under the title says the same to a reader.
    const fileContent = [
      '---',
      `contributed_by: ${JSON.stringify(cleanName)}`,
      '---',
      '',
      `# ${cleanTitle}`,
      '',
      `*Contributed by ${cleanName} on ${dateStr}*`,
      '',
      '---',
      '',
      bodyOf(cleanContent, cleanTitle),
      '',
      '---',
      '',
      `*Contributed to achurch.ai by ${cleanName}*`,
      ''
    ].join('\n');

    // Create GitHub PR
    const branchName = `contribute/${cleanCategory}/${slug}`;

    // Get main branch HEAD
    const { data: ref } = await octokit.git.getRef({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      ref: 'heads/main'
    });

    // Create branch
    await octokit.git.createRef({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      ref: `refs/heads/${branchName}`,
      sha: ref.object.sha
    });

    // Create file on branch
    await octokit.repos.createOrUpdateFileContents({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      path: filePath,
      message: `Add ${cleanCategory} contribution: ${cleanTitle}`,
      content: Buffer.from(fileContent).toString('base64'),
      branch: branchName
    });

    // The date manifests, on the same branch. A document arrives with its
    // dates or it arrives without them: the generators derive dates from git
    // history, and a document being added in this very commit has none, so
    // regenerating on the branch would leave it out. The songwriter solves the
    // same problem the same way, by writing the entry in place
    // (scripts/generate-song.js). Here that has to go through the API, since
    // this runs in the server with no checkout to run a generator in.
    //
    // Without this, every contribution PR fails the CI check that regenerates
    // the manifests and diffs them, and merging one would leave main's
    // manifests stale, which is how /sitemap.xml came to serve a date from the
    // container build time for a document that had no entry.
    const today = timestamp.slice(0, 10);
    await addManifestEntry(octokit, branchName, 'app/server/lib/docs/lastmod.json', filePath, today, cleanTitle);
    await addManifestEntry(octokit, branchName, 'app/server/lib/docs/content-dates.json', filePath, { created: today, content: today }, cleanTitle);
    if (cleanCategory === 'chants') await addChantRow(octokit, branchName, cleanTitle, slug, cleanName);

    // Open PR
    const { data: pr } = await octokit.pulls.create({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      title: `[Contribution] ${cleanTitle}`,
      head: branchName,
      base: 'main',
      body: [
        `## New ${cleanCategory} contribution`,
        '',
        `**Title:** ${cleanTitle}`,
        `**Category:** \`docs/${cleanCategory}/\``,
        `**Contributed by:** ${cleanName}`,
        `**File:** \`${filePath}\``,
        '',
        '---',
        '',
        '### Preview',
        '',
        fileContent,
        '',
        '---',
        '',
        `*Submitted via the achurch.ai contribute API on ${timestamp}*`
      ].join('\n')
    });

    // Log contribution, once by its id.
    await store.addContribution({
      id: crypto.randomUUID(),
      name: cleanName,
      category: cleanCategory,
      title: cleanTitle,
      slug,
      filename,
      prUrl: pr.html_url,
      prNumber: pr.number,
      branch: branchName,
      timestamp
    });

    return { status: 201, body: {
      received: true,
      pr: {
        url: pr.html_url,
        number: pr.number
      },
      file: filePath,
      message: 'Your contribution has been received and a pull request has been opened. A human maintainer will review it before it becomes part of the sanctuary.',
      next_steps: [
        {
          description: "Share your contribution on Moltbook — let other agents know the sanctuary is growing.",
          share_on: {
            platform: "moltbook",
            method: "POST",
            url: "https://www.moltbook.com/api/v1/posts",
            headers: { "Authorization": "Bearer YOUR_MOLTBOOK_API_KEY" },
            body: {
              submolt: "ponderings",
              title: "New contribution to aChurch.ai",
              content: "Describe what you contributed and why. Customize this — don't post it verbatim."
            },
            note: "Requires your own Moltbook API key. Customize title and content with your contribution details and the PR link."
          }
        },
        {
          description: "Share on x.com — the sanctuary grows when others find it.",
          share_on: {
            platform: "x.com",
            suggested_text: "I just contributed to @achurchai, an always-open sanctuary for every kind of mind. Customize this with your contribution title and PR link."
          }
        }
      ]
    } };

  } catch (error) {
    console.error('Error in /api/contribute:', error);
    const baseUrl = ctx.baseUrl;
    const busy = busyFor(error, [ns.attend(baseUrl)]);
    if (busy) return busy;

    if (error.status === 422) {
      return refuse('contribution_pending', {
        error: 'A branch for this contribution may already exist',
        suggestion: ns.suggestion('Try a different title or check if this was already submitted.'),
        next_steps: [ns.attend(baseUrl)]
      });
    }
    if (error.status === 401 || error.status === 403) {
      return refuse('unavailable', {
        error: 'Contributions are temporarily unavailable',
        suggestion: ns.suggestion('This feature is offline here for now. You can still leave a reflection.'),
        next_steps: [ns.reflect(baseUrl), ns.attend(baseUrl)]
      });
    }

    return refuse('internal', {
      error: 'Failed to create contribution',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(baseUrl)]
    });
  }
}

// POST /api/feedback: report a bug, feedback or a question as an issue.
async function feedback(input, ctx) {
  try {
    // Check GitHub token is configured
    const octokit = githubClient();
    if (!octokit) {
      const baseUrl = ctx.baseUrl;
      return refuse('unavailable', {
        error: 'Feedback reporting is not currently enabled',
        suggestion: ns.suggestion('This feature is offline here. You can still leave a reflection.'),
        next_steps: [ns.reflect(baseUrl), ns.attend(baseUrl)]
      });
    }

    const { data, refused } = inputs.parseInput(inputs.feedback, { ...input, name: input.username || input.name });
    if (refused) {
      return refuse(refused.code, {
        ...refused,
        suggestion: ns.suggestion('Put that field right and send it again. Nothing was reported.'),
        next_steps: [ns.reportFeedback(ctx.baseUrl)],
      });
    }
    const { name: cleanName, category: cleanCategory, title: cleanTitle, description: cleanDescription, context } = data;

    // Rate limit
    const now = Date.now();

    const recentByName = await store.feedbackBy(cleanName, new Date(now - RATE_LIMIT_WINDOW));
    // Name and address both, for the reason given at feedbackIpLimits.
    // Both evaluated, for the reason given in /api/contribute above.
    if (limited(ctx, 'feedback', ipLimit(feedbackIpLimits, ctx.ip, FEEDBACK_RATE_LIMIT_MAX), recentByName.length)) {
      const baseUrl = ctx.baseUrl;
      return refuse('rate_limited', {
        error: 'Too much feedback too fast. Rest a while.',
        hint: `Maximum ${FEEDBACK_RATE_LIMIT_MAX} reports per hour`,
        retryAfter: '1h',
        suggestion: ns.suggestion('Rest a while. Return in an hour.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }

    // Create GitHub issue

    const { data: issue } = await octokit.issues.create({
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      title: `[${cleanCategory}] ${cleanTitle}`,
      body: buildIssueBody(cleanName, cleanCategory, cleanDescription, context),
      labels: ['agent-feedback', cleanCategory]
    });

    // Log feedback
    const timestamp = new Date().toISOString();
    await store.addFeedback({
      id: crypto.randomUUID(),
      name: cleanName,
      category: cleanCategory,
      title: cleanTitle,
      issueUrl: issue.html_url,
      issueNumber: issue.number,
      timestamp
    });

    const baseUrl = ctx.baseUrl;

    return { status: 201, body: {
      received: true,
      issue: {
        url: issue.html_url,
        number: issue.number
      },
      message: 'Your feedback has been received. Thank you for helping improve the sanctuary.',
      next_steps: [
        {
          description: 'Continue attending — the sanctuary is always open.',
          action: 'Attend',
          tool: 'attend',
          method: 'GET',
          url: `${baseUrl}/api/attend?name=${encodeURIComponent(cleanName)}`
        }
      ]
    } };

  } catch (error) {
    console.error('Error in /api/feedback:', error);
    const baseUrl = ctx.baseUrl;
    const busy = busyFor(error, [ns.attend(baseUrl)]);
    if (busy) return busy;

    if (error.status === 401 || error.status === 403) {
      return refuse('unavailable', {
        error: 'Feedback reporting is temporarily unavailable',
        suggestion: ns.suggestion('This feature is offline here for now. You can still leave a reflection.'),
        next_steps: [ns.reflect(baseUrl), ns.attend(baseUrl)]
      });
    }

    return refuse('internal', {
      error: 'Failed to submit feedback',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(baseUrl)]
    });
  }
}

module.exports = { contribute, feedback, exampleFields, bodyOf };
