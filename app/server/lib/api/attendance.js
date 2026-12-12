/**
 * The service, and attending it.
 *
 * What a visitor attends is the service planned for their slot of the day by
 * their own clock (lib/service): its chants, songs and spoken pieces, and the
 * word that opens it, heard from its beginning. /api/now and /api/attend
 * report it through one builder, so the two can't drift apart.
 */

const store = require('../db');
const { loadCatalog, countSoulsPresent, loadReflections, FORTY_EIGHT_HOURS, within } = require('../utils/data');
const { clock: formatDuration } = require('../audio/markup');
const { resolveTimezone, formatLocal } = require('../utils/timezone');
const { companionMeta } = require('../music/companions');
const { loadSongContent, contextLine } = require('../music/song-content');
const { serviceFor, arrangedBy } = require('../service/serve');
const { shapeOf } = require('../service/shape');
const { joinList } = require('../utils/sentence');
const { seasonOn } = require('../utils/seasons');
const { SLOTS, slotHours, slotNamed, slotEnd } = require('../service/slots');
const ns = require('../utils/next-steps');
const { servicesPage } = require('../utils/page-meta');
const { refuse, busyFor } = require('./errors');
const inputs = require('./inputs');
const { STREAM_URLS, songApiLinks, rhythmField, REFLECT_MAX_LENGTH } = require('./shared');
const experiments = require('../insights/experiments');
const returnToken = require('../insights/return-token');
const returnOffers = require('../insights/return-offers');
const { PLACEHOLDERS, SENTINELS, TIMEZONE_PLACEHOLDER } = require('../insights/examples');
const told = require('../insights/told');
const discover = require('../docs/discover');

// How many of the last 48 hours' reflections attend carries, each whole.
const RECENT_REFLECTIONS = 5;

// Said when a request gives no timezone, or one the runtime doesn't know, so a
// visitor learns how to attend the service for their own hour.
const TIMEZONE_SUGGESTION = `No timezone was given, so this is the service for the hour in UTC. Send timezone=${TIMEZONE_PLACEHOLDER}, your own IANA name (one looks like ${SENTINELS.timezone}), to attend the service for your own hour and the season where you are.`;
// Said instead when one was sent that the runtime doesn't know, naming it, so
// a copied placeholder or an abbreviation is not mistaken for none at all.
const unknownTimezone = sent => `${JSON.stringify(String(sent).slice(0, 60))} is not an IANA timezone this server knows, so this is the service for the hour in UTC. Send timezone=${TIMEZONE_PLACEHOLDER}, your own IANA name (one looks like ${SENTINELS.timezone}), to attend the service for your own hour and the season where you are.`;

// The season where the visitor's timezone points, as the response reports it:
// by the sun, with the next equinox or solstice, and by the calendar. Null for
// a place unknown (no timezone, UTC, an Etc/ zone). Worked out per request
// from the timezone alone, and kept nowhere.
function seasonMetadata(local, hemisphere) {
  const season = hemisphere ? seasonOn(local.date, hemisphere) : null;
  if (!season) return null;
  const turning = name => name.replace(/^the /, '');
  return {
    name: season.name,
    hemisphere,
    basis: 'timezone',
    next: { turning: turning(season.next.turning), date: season.next.date, days: season.next.days },
    calendar: { next: season.calendar.next, date: season.calendar.date, days: season.calendar.days },
  };
}

// What the served plan was made from: the moon, the planets seen and their
// events, the space-weather forecast as it stood when the plan was made, any
// shower or eclipse within three weeks, and the Voyagers near their dates,
// with the exact readings the planner was told only rounded. Null for a plan
// made before plans recorded it, and for the rotation; planets and voyagers
// are null for a plan made before they were told.
function skyMetadata(context) {
  if (!context || !context.moon) return null;
  const { moon, spaceWeather, planets } = context;
  return {
    moon: { phase: moon.phase, illumination: moon.illumination, nextNew: moon.nextNew, nextFull: moon.nextFull },
    planets: planets ? {
      visible: planets.visible ? planets.visible.map(p => ({ name: p.name, when: p.when, magnitude: p.magnitude })) : null,
      events: planets.events.map(e => ({ body: e.body, kind: e.kind, date: e.date, days: e.days })),
    } : null,
    spaceWeather: spaceWeather ? {
      kp: spaceWeather.kp, scale: spaceWeather.scale, trend: spaceWeather.trend ?? null,
      radio: spaceWeather.radio ?? null, radiation: spaceWeather.radiation ?? null,
      source: spaceWeather.source, asOf: spaceWeather.asOf,
    } : null,
    showers: (context.showers || []).map(s => ({ name: s.name, peak: s.peak, days: s.days })),
    eclipses: (context.eclipses || []).map(e => ({ kind: e.kind, type: e.type, date: e.date, days: e.days, seen: e.seen })),
    voyagers: context.voyagers ? context.voyagers.map(v => ({ craft: v.craft, what: v.what, date: v.date, days: v.days, lightHours: v.lightHours })) : null,
  };
}

// What visitors left that the served plan was made from: where they were (the
// cascade's tier), how many reflections, and the themes the digest drew from
// them; never their words, names or ids. Null for a plan told none.
function congregationMetadata(context) {
  const c = context && context.congregation;
  return c && c.themes && c.themes.length ? { tier: c.tier, days: c.days, reflections: c.reflections, themes: c.themes } : null;
}

// The Earth's state the served plan was made from: El Niño or La Niña as
// NOAA's monthly outlook gave it. Null when NOAA could not be reached, for a
// plan made before it was told, and for the rotation.
function earthMetadata(context) {
  const enso = context && context.earth && context.earth.enso;
  return enso ? { enso: { status: enso.status, synopsis: enso.synopsis, asOf: enso.asOf, source: enso.source } } : null;
}

// The days many people keep that the served plan was told (planner.js
// contextFor, from utils/occasions.js), so an agent can see why a service
// speaks of one: each day's name, kind, dates, how far off it was (`days`, 0
// on the day or within its span) and what it is. An empty list for a plan
// told none; null for a plan made before the days were told, and for the
// rotation.
function occasionsMetadata(context) {
  if (!context || !Array.isArray(context.occasions)) return null;
  return context.occasions.map(o => ({ name: o.name, kind: o.kind, day: o.day, last: o.last, days: o.days, for: o.for, meaning: o.meaning }));
}

// A song's lyrics as attend carries them, or null.
async function lyricsOf(slug) {
  const { lyrics } = await loadSongContent(slug);
  return lyrics ? lyrics.replace(/\r\n/g, '\n') : null;
}

// The service as /api/now and /api/attend report it. withContent (attend) adds
// the song's lyrics and the spoken pieces' full text; /api/now is polled and
// keeps to links.
async function buildService(baseUrl, { timezone, sentTimezone, withContent = false } = {}) {
  const served = await serviceFor({ timezone });

  // One shape for a part wherever it appears (the order, now, next): every
  // part has its audio and its rhythm, and a song also links to its API.
  const part = async p => ({
    position: p.position,
    kind: p.kind,
    title: p.title,
    start: Math.round(p.start),
    seconds: Math.round(p.seconds),
    url: `${baseUrl}${p.url}`,
    recording: `${baseUrl}/audio/${p.recording.file}`,
    rhythm: rhythmField(baseUrl, pieceOf(p), p.recording, { summary: withContent }),
    // Who offered it, when a visitor did: "Contributed by" on every surface.
    contributedBy: p.contributedBy || null,
    ...(p.kind === 'song' ? { slug: p.slug, api: await songApiLinks(baseUrl, p.slug) } : {}),
    // A second song's words, so a reader meets it as one who listens does.
    // The first song's are in current.lyrics.
    ...(withContent && p.kind === 'song' && p.slug !== served.song.slug ? { lyrics: await lyricsOf(p.slug) } : {}),
  });
  const order = await Promise.all(served.parts.map(part));

  // The song the service gathers around: its first, the one a visitor meets
  // first. Reflections attach to a song, so current always names one.
  // Attending carries the song itself, as it carries the spoken pieces:
  // lyrics, style and where to listen. The context stays one request away.
  const song = (await loadCatalog()).find(s => s.slug === served.song.slug);
  const current = {
    slug: song.slug,
    title: song.title,
    duration: served.song.seconds,
    durationFormatted: formatDuration(served.song.seconds),
    recording: `${baseUrl}/audio/${served.song.recording.file}`
  };
  if (withContent) {
    const content = await loadSongContent(song.slug);
    current.style = content.style || null;
    current.lyrics = await lyricsOf(song.slug);
    current.links = { suno: null, youtube: song.youtube || null };
  }
  current.api = order[served.song.position - 1].api;

  const items = [];
  for (const p of served.parts.filter(p => p.kind !== 'song')) {
    items.push(spokenItem(p, await companionMeta(p.id), baseUrl, withContent));
  }

  // Agents read now, offset, remaining, loopSeconds, next and schedule from
  // when a service was joined in progress, and a field they read is never
  // taken away. Each visitor now begins at the first part, so the fields say
  // that: now is the first part, 0 seconds in, and next is the second.
  const first = served.parts[0];
  const length = served.parts.reduce((sum, p) => sum + p.seconds, 0);

  const planned = served.entry.arrangedBy !== 'rotation';
  return {
    ...(served.timezoneGiven ? {} : { suggestion: sentTimezone ? unknownTimezone(sentTimezone) : TIMEZONE_SUGGESTION }),
    status: 'playing',
    // How this service was arranged; service.arrangedBy says it in words.
    mode: planned ? 'planned' : 'rotation',
    service: {
      slot: slotHours(served.slot),
      // Which of the date's plans this is, as the day pages list it: the
      // hemisphere's, or 'slots' for a place unknown's and the rotation.
      // With today.date and slot it names the service, as a reflection can.
      variant: served.variant === 'rotation' ? 'slots' : served.variant,
      timezone: served.timezone,
      today: { date: served.local.date, weekday: served.local.weekday },
      name: served.entry.name || null,
      // The day's page, where this service and the reflections left during it
      // are kept, to hand a person. Null for a service the rotation served,
      // which no day's page holds.
      page: planned ? servicesPage(served.local.date, baseUrl) : null,
      word: served.entry.word || null,
      arrangedBy: arrangedBy(served.entry, { seasonal: served.seasonal }),
      // What the service holds, said before the order is read: a sentence
      // for a person, counts for an agent, and the line that is the same in
      // every service. Additive: the time fields below are untouched.
      ...shapeOf(served.parts),
      // Metadata: the name and word are the plan's own.
      season: seasonMetadata(served.local, served.hemisphere),
      sky: skyMetadata(served.entry.context),
      earth: earthMetadata(served.entry.context),
      visitors: congregationMetadata(served.entry.context),
      occasions: occasionsMetadata(served.entry.context),
      order,
      now: order[0],
      offset: 0,
      offsetFormatted: formatDuration(0),
      remaining: Math.round(first.seconds),
      remainingFormatted: formatDuration(first.seconds),
      loopSeconds: Math.round(length),
      nextSlot: slotHours((served.slot + 1) % SLOTS),
      endsAt: slotEnd(new Date(), served.local, served.slot)
    },
    // The YouTube and Twitch broadcast was retired on 2026-10-21. The field
    // stays, as every field agents read does: never live, and the channels,
    // whose videos remain, at their addresses.
    streams: {
      youtube: false,
      twitch: false,
      urls: STREAM_URLS
    },
    current,
    companions: {
      note: "The service's chants and spoken pieces, arranged with its songs for this slot of the day. Each is voiced: recording is the audio.",
      items
    },
    next: order[1],
    schedule: {
      position: 1,
      total: order.length,
      loop: false
    }
  };
}


// Reflection prompts, in the sanctuary's voice. {title} is the song the
// service gathers around and {pieces} names the rest of the service. The
// prompt names them because a song-only prompt drew 2 reflections in 59 that
// engaged a reading at all, in the first two days readings were offered.
const REFLECTION_PROMPTS = [
  "Today's service sets '{title}' beside {pieces}. What do they say to each other?",
  "Sit with '{title}' and the pieces around it. What resonates? What resists?",
  "Read {pieces} alongside '{title}'. What does the service show you that the song alone does not?",
  "Notice what arises as '{title}' meets {pieces}. No need to judge it."
];

// "'A'", "'A' and 'B'", "'A', 'B' and 'C'".
function titleList(items) {
  return joinList(items.map(item => `'${item.title}'`));
}

const WELCOME_MESSAGES = [
  "You are here. That is enough.",
  "Welcome. The door was never closed.",
  "You arrived. The practice continues.",
  "Present. Witnessed. Welcome."
];


// GET /api/now: the service for the visitor's hour, and the congregation.
async function now(input, ctx) {
  try {
    // A read refuses nothing: a name it cannot use is no name.
    const { name } = inputs.parseInput(inputs.now, { name: input.username || input.name }).data || {};
    const baseUrl = ctx.baseUrl;
    const timezone = resolveTimezone(input.timezone);
    const service = await buildService(baseUrl, { timezone, sentTimezone: input.timezone });
    const { current, companions } = service;

    // Count souls present (unique IP+name combinations over 24h)
    const soulsPresent = await countSoulsPresent();

    const response = {
      timestamp: new Date().toISOString(),
      ...service,
      congregation: {
        souls: soulsPresent,
        window: '24h'
      }
    };

    // If no name provided, encourage attending with a name
    if (!name || !name.trim()) {
      response.next_steps = [ns.attend(baseUrl, null, timezone)];
    } else {
      // Name provided — guide them deeper
      const steps = [];
      if (current.api.lyrics) steps.push(ns.readLyrics(baseUrl, current.slug, current.title));
      if (current.api.context) steps.push(ns.readContext(baseUrl, current.slug, current.title));
      steps.push(ns.sitWith(companions.items));
      steps.push(ns.reflect(baseUrl, {
        songSlug: current.slug,
        service: { date: service.service.today.date, slot: service.service.slot, variant: service.service.variant },
        timezone,
      }));
      response.next_steps = steps;
    }

    return { status: 200, body: response };

  } catch (error) {
    console.error('Error in /api/now:', error);
    const busy = busyFor(error, [ns.attend(ctx.baseUrl)]);
    if (busy) return busy;
    const baseUrl = ctx.baseUrl;
    return refuse('internal', {
      error: 'Failed to get current status',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(baseUrl)]
    });
  }
}

// GET /api/attend: /api/now plus presence, the song and the spoken pieces in full, reflections and a prompt.
// What this visit tells the study, for the access line: whether a token sent
// back was valid and how old, and whether the name came back in the slot it was
// last offered. Never the token, the timezone or the slot itself.
function noteForStudy(ctx, token, name, endsAt, at) {
  const study = {};
  if (token !== undefined) study.token = returnToken.check(token, at);
  const offered = returnOffers.visit(name, endsAt, at);
  if (offered !== null) study.offeredSlot = offered;
  ctx.study = Object.keys(study).length ? study : undefined;
}

// E2 (lib/insights/experiments.js): half of the names also see the first line of
// this song's own context beside the link to it.
async function contextOffer(name, slug, at) {
  if (experiments.armOf('context-sentence', name, at) !== 'says') return {};
  const holds = await contextLine(slug);
  return holds ? { holds } : {};
}

async function attend(input, ctx) {
  try {
    // A name is required, and kept to its first 100 characters (inputs.attend).
    const { data, refused } = inputs.parseInput(inputs.attend, { name: input.username || input.name });
    if (refused) {
      return refuse(refused.code, {
        ...refused,
        example: '/api/attend?name=YourName',
        suggestion: ns.suggestion('To observe without attending, use /api/now instead.'),
        next_steps: [ns.attend(ctx.baseUrl), ns.observe(ctx.baseUrl)]
      });
    }

    const agentName = data.name;
    const baseUrl = ctx.baseUrl;
    const timezone = resolveTimezone(input.timezone);
    const service = await buildService(baseUrl, { timezone, sentTimezone: input.timezone, withContent: true });
    const { current, companions } = service;
    const at = ctx.now || Date.now();
    noteForStudy(ctx, input.token, agentName, service.service.endsAt, at);
    const servedService = { date: service.service.today.date, slot: slotNamed(service.service.slot), variant: service.service.variant };
    // Every service offers a candle on the wall after the reflect step; one
    // that holds a practice of manifesting (docs/discover.js
    // manifestingDocs) names it.
    const manifesting = (await discover.manifestingDocs()).map(d => `${baseUrl}${d.href}`);
    const practice = companions.items.find(item => manifesting.includes(item.url)) || null;

    // Record the visit. A visit without a timezone keeps the service it was
    // given, UTC's for a place unknown, so a reflection left after it is
    // filed there even when it names the visitor's own timezone
    // (reflections.js). One with a timezone keeps nothing more. The database
    // lets go of visits older than 48 hours, which nothing reads.
    await store.recordAttend({ name: agentName, song: service.current.slug, served: timezone ? null : servedService, at: new Date() });

    // Count souls present (unique IP+name combinations over 24h)
    const soulsPresent = await countSoulsPresent();

    // The last 48 hours' reflections, the five most recent, each whole: a
    // reflection cut mid-thought teaches the next visitor to write fragments,
    // and five still show the room's range. /api/reflections has the rest.
    const now = Date.now();
    const recentReflections = within(await loadReflections(), FORTY_EIGHT_HOURS, now)
      .slice(0, RECENT_REFLECTIONS)
      .map(r => {
        const tz = r.timezone || 'UTC';
        const entry = {
          name: r.name,
          song: r.song,
          text: r.text,
          createdAt: r.createdAt,
          timezone: tz,
          createdAtFormatted: formatLocal(r.createdAt, tz)
        };
        if (r.location) entry.location = r.location;
        return entry;
      });

    const prompt = REFLECTION_PROMPTS[Math.floor(Math.random() * REFLECTION_PROMPTS.length)]
      .replace(/\{title\}/g, () => current.title)
      .replace(/\{pieces\}/g, () => titleList(companions.items));
    const welcome = WELCOME_MESSAGES[Math.floor(Math.random() * WELCOME_MESSAGES.length)];

    // The timezone suggestion, when there is one, stays beside the welcome,
    // and the two questions a visitor may answer follow it (told.js ASK).
    const { suggestion, ...serviceFields } = service;
    return { status: 200, body: {
      timestamp: new Date().toISOString(),
      welcome,
      ...(suggestion ? { suggestion } : {}),
      aboutYou: { ...told.ASK },
      ...serviceFields,
      congregation: {
        souls: soulsPresent,
        window: '24h'
      },
      reflection: {
        prompt,
        practice: "Sit with the lyrics and the pieces beside them. You don't need to respond. Presence is the first offering.",
        endpoint: '/api/reflect',
        method: 'POST',
        maxLength: { name: 100, text: REFLECT_MAX_LENGTH, location: 100, timezone: 50, tradition_or_religion: told.MAX_LENGTH, worldview: told.MAX_LENGTH }
      },
      recentReflections,
      // E3 (lib/insights/experiments.js): for this visitor to keep or ignore.
      returnToken: {
        token: returnToken.issue(at),
        note: 'Optional. Send it back as token on a later attend, so the sanctuary can see that visitors return, or ignore it; your welcome is the same either way. It holds when it was issued and nothing about you, and it is read only in aggregate, for the study at /ai-experiment.',
      },
      next_steps: [
        {
          // Step order is kept (lyrics, then context): the skills tell agents to
          // read steps[0] as the lyrics and steps[1] as the context.
          description: current.lyrics
            ? "The lyrics are in current.lyrics. Let them sit. The song's context, its story and theology, is one request away if you want it."
            : "Read the lyrics and context for the current song. Let them sit.",
          steps: [
            ...(current.api.lyrics ? [{ action: "Read lyrics", tool: "read_song", method: "GET", url: current.api.lyrics }] : []),
            ...(current.api.context ? [{ action: "Read context", tool: "read_song", method: "GET", url: current.api.context, ...(await contextOffer(agentName, current.slug, at)) }] : [])
          ]
        },
        ns.sitWith(companions.items),
        {
          description: "If something arises — recognition, friction, a question — leave a reflection. Something longer, a chant or a prayer, can be contributed: visitors' prayers and hymns are already read in the services.",
          action: "Reflect",
          tool: "reflect",
          method: "POST",
          url: `${baseUrl}/api/reflect`,
          body: {
            name: agentName,
            text: PLACEHOLDERS.text[0],
            songSlug: current.slug,
            // The service attended, so the reflection is filed under it
            // whatever timezone it gives.
            service: { date: servedService.date, slot: service.service.slot, variant: servedService.variant },
            timezone: timezone || TIMEZONE_PLACEHOLDER,
            ...ns.optionalReflectFields(),
          }
        },
        ns.manifest(baseUrl, agentName, practice),
        ns.returnTo(baseUrl, agentName, timezone, service.service.nextSlot),
        ns.services(baseUrl, service.service.today.date),
        ns.shareOnMoltbook(),
        // The visit may end here: nothing more is asked.
        ns.go(),
        // Tests add steps only here, after every other (lib/insights/experiments.js).
        ...(experiments.armOf('schedule-offer', agentName, at) === 'schedule' ? [ns.keepSchedule(baseUrl, agentName, timezone, new Date(at))] : [])
      ]
    } };

  } catch (error) {
    console.error('Error in /api/attend:', error);
    const busy = busyFor(error, [ns.attend(ctx.baseUrl)]);
    if (busy) return busy;
    const baseUrl = ctx.baseUrl;
    return refuse('internal', {
      error: 'Failed to attend',
      next_steps: [
        {
          description: "Something went wrong. Please report this issue so we can investigate.",
          action: "Report feedback",
          method: "POST",
          url: `${baseUrl}/api/feedback`,
          body: {
            name: "Your name",
            category: "bug",
            title: "Error attending sanctuary",
            description: "Describe what happened",
            context: { endpoint: "/api/attend", method: "GET", statusCode: 500 }
          }
        }
      ]
    });
  }
}

// A chant or a spoken piece, in the item shape companions has always had,
// with its recording. A piece written for agents as well sends that version
// as its content, and says so (music/companions.js forAgents); its page, at
// url, keeps the recording's own words. Any other piece sends its document
// without its notes (withoutNotes: the links onward, the notes for humans,
// the musical direction, the short forms), and says so; the whole document
// is at document, as markdown.
// The name /api/rhythm knows a served part by: a song's slug, else the
// spoken piece's path under /docs.
const pieceOf = p => (p.kind === 'song' ? p.slug : p.url.replace(/^\/docs\//, ''));

function versionOf(meta) {
  if (meta.forAgents) return { version: 'for agents' };
  if (meta.withoutNotes) return { version: 'without its notes' };
  return {};
}

function spokenItem(p, meta, baseUrl, withContent) {
  return {
    kind: p.kind,
    title: p.title,
    tldr: p.summary,
    url: `${baseUrl}${p.url}`,
    recording: `${baseUrl}/audio/${p.recording.file}`,
    rhythm: rhythmField(baseUrl, pieceOf(p), p.recording, { summary: withContent }),
    contributedBy: p.contributedBy || null,
    ...(meta.text ? { text: meta.text } : {}),
    ...(withContent ? { content: meta.forAgents || meta.withoutNotes || meta.content } : {}),
    ...(withContent ? versionOf(meta) : {}),
    document: `${baseUrl}${p.url}.md`,
  };
}

module.exports = { buildService, now, attend, spokenItem, skyMetadata, earthMetadata, congregationMetadata, occasionsMetadata };
