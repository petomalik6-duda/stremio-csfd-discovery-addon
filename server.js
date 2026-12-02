import 'dotenv/config';
import express from 'express';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cacheStats } from './src/cache.js';
import { searchFilmography } from './src/discovery.js';
import { getMetaById, toPublicMeta } from './src/meta.js';
import { getPersonCreditRoles, getPersonCredits, getPersonMeta, searchPeople } from './src/people.js';
import { probeTmdb } from './src/tmdb.js';

const PORT = Number(process.env.PORT || 10000);
const ADDON_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const ADDON_ID = process.env.ADDON_ID || 'cz.csfd.discovery.v1';
const FILMOGRAPHY_PAGE_SIZE = 20;
export const app = express();
const addonRoutes = express.Router();

const searchExtra = [{ name: 'search', isRequired: true }];
const pagedSearchExtra = [...searchExtra, { name: 'skip' }];
const catalogs = [
  { type: 'person', id: 'csfd-people', name: '👤 Osoby', extra: searchExtra },
  { type: 'movie', id: 'csfd-person-movies', name: '🎬 Filmografia osoby – filmy', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'series', id: 'csfd-person-series', name: '📺 Filmografia osoby – seriály', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'movie', id: 'csfd-person-creator-movies', name: '🎥 Réžia/produkcia osoby – filmy', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'series', id: 'csfd-person-creator-series', name: '🎥 Réžia/produkcia osoby – seriály', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'movie', id: 'csfd-person-upcoming-movies', name: '📅 Pripravované filmy osoby', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'series', id: 'csfd-person-upcoming-series', name: '📅 Pripravované seriály osoby', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'movie', id: 'csfd-person-special-movies', name: '🎞️ Dokumenty a krátke filmy osoby', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE },
  { type: 'series', id: 'csfd-person-documentary-series', name: '🎞️ Dokumentárne seriály osoby', extra: pagedSearchExtra, pageSize: FILMOGRAPHY_PAGE_SIZE }
];

const manifest = {
  id: ADDON_ID,
  version: ADDON_VERSION,
  name: 'ČSFD – osoby a filmografia',
  description: 'Rýchle fuzzy vyhľadávanie osôb s čistým profilom a posterovými katalógmi pre filmy, seriály, réžiu/produkciu, pripravované tituly a dokumenty.',
  resources: [
    'catalog',
    { name: 'meta', types: ['movie', 'series', 'person'], idPrefixes: ['tt', 'tmdb:', 'person:'] }
  ],
  types: ['movie', 'series', 'person'],
  catalogs,
  idPrefixes: ['tt', 'tmdb:', 'person:'],
  behaviorHints: { configurable: false, configurationRequired: false },
  nuvio: {
    people: {
      enabled: true,
      catalogId: 'csfd-people',
      idPrefix: 'tmdb:',
      richProfiles: true,
      compactProfileText: true,
      fuzzySearchVersion: 2,
      parallelSearch: true
    },
    filmography: {
      standardMediaIds: true,
      completeResponse: true,
      ratingSource: 'TMDB',
      pagination: true,
      pageSize: FILMOGRAPHY_PAGE_SIZE,
      modes: ['acting', 'creator', 'upcoming', 'documentary']
    }
  }
};

const arcManifest = {
  ...manifest,
  id: ADDON_ID + '.arc-test',
  version: '1.0.5',
  name: 'ČSFD – filmografia (Arc test)',
  types: ['movie'],
  resources: ['catalog', { name: 'meta', types: ['movie'], idPrefixes: ['csfd-person:', 'tt', 'tmdb:'] }],
  catalogs: [{ type: 'movie', id: 'csfd-arc-people', name: 'Osoby – filmografia (test)', extra: searchExtra }],
  nuvio: { ...manifest.nuvio, people: { ...manifest.nuvio.people, catalogId: 'csfd-arc-people', idPrefix: 'csfd-person:' } },
  idPrefixes: ['csfd-person:', 'tt', 'tmdb:']
};

const hybridManifest = {
  ...arcManifest,
  id: ADDON_ID + '.arc-hybrid',
  version: '1.0.10',
  catalogs: [{ type: 'movie', id: 'csfd-hybrid-people', name: 'Osoby – profil herca', extra: searchExtra }],
  nuvio: { ...arcManifest.nuvio, people: { ...arcManifest.nuvio.people, catalogId: 'csfd-hybrid-people' } },
  name: 'ČSFD – filmografia (Hybrid test)',
  resources: ['catalog', { name: 'meta', types: ['movie'], idPrefixes: ['csfd-person:'] }],
  idPrefixes: ['csfd-person:']
};

const cleanHybridManifest = {
  ...hybridManifest,
  id: ADDON_ID + '.actor-profile-clean',
  version: '1.0.1',
  name: 'ČSFD – Profil herca (Clean)',
};
const nuvioManifest = {
  ...cleanHybridManifest,
  id: ADDON_ID + '.nuvio',
  version: '1.2.0',
  name: 'ČSFD – osoby a filmografia (Nuvio)',
  types: ['movie', 'series'],
  catalogs: [...cleanHybridManifest.catalogs, ...catalogs.filter(c => c.type !== 'person')]
};

const streamUpPeopleCatalog = {
  type: 'movie', id: 'csfd-streamup-people', name: 'Osoby – filmografia', extra: searchExtra
};
const streamUpBiographyCatalog = { ...streamUpPeopleCatalog, name: 'Osoby – detail a biografia' };
const streamUpFilmographyCatalog = { ...streamUpPeopleCatalog, id: 'csfd-streamup-filmography' };
const streamUpPersonPrefix = 'csfd-streamup-person:';
const streamUpPersonId = /^csfd-streamup-person:([1-9]\d*)(?::(cast|crew|info))?$/;
const streamUpCreditSections = { cast: 'Účinkovanie', crew: 'Tvorba (Crew)' };

const streamUpManifest = {
  id: ADDON_ID + '.streamup.episodes',
  version: '1.4.4',
  name: 'ČSFD – StreamUp Person Search (iOS Hybrid)',
  description: 'Vyhľadávanie osôb s fotografiami, biografiou a filmografiou.',
  types: ['movie'],
  catalogs: [streamUpBiographyCatalog, streamUpFilmographyCatalog],
  resources: [
    'catalog',
    { name: 'meta', types: ['movie'], idPrefixes: [streamUpPersonPrefix] }
  ],
  idPrefixes: [streamUpPersonPrefix],
  behaviorHints: cleanHybridManifest.behaviorHints
};

const nuvioHybridPrefix = 'csfd-nuvio-hybrid-person:';
const nuvioHybridCatalog = {
  ...streamUpPeopleCatalog,
  id: 'csfd-nuvio-hybrid-people',
  name: 'Osoby – Hybrid test'
};
const nuvioHybridFilmographyCatalogs = [
  { type: 'movie', id: 'csfd-nuvio-hybrid-cast-movies', name: 'Hybrid – Účinkovanie · filmy', role: 'cast' },
  { type: 'series', id: 'csfd-nuvio-hybrid-cast-series', name: 'Hybrid – Účinkovanie · seriály', role: 'cast' },
  { type: 'movie', id: 'csfd-nuvio-hybrid-crew-movies', name: 'Hybrid – Tvorba · filmy', role: 'crew' },
  { type: 'series', id: 'csfd-nuvio-hybrid-crew-series', name: 'Hybrid – Tvorba · seriály', role: 'crew' }
];
const nuvioHybridManifest = {
  ...streamUpManifest,
  id: ADDON_ID + '.nuvio.hybrid-test',
  version: '1.0.1',
  name: 'ČSFD – Nuvio Person Search (Hybrid test)',
  types: ['movie', 'series'],
  catalogs: [
    nuvioHybridCatalog,
    ...nuvioHybridFilmographyCatalogs.map(({ type, id, name }) => ({ type, id, name, extra: pagedSearchExtra }))
  ],
  resources: ['catalog', { name: 'meta', types: ['movie'], idPrefixes: [nuvioHybridPrefix] }],
  idPrefixes: [nuvioHybridPrefix]
};
const nuvioHybridPersonId = /^csfd-nuvio-hybrid-person:([1-9]\d*)(?::(cast|crew|info))?$/;

const streamUpDetailManifest = {
  ...cleanHybridManifest,
  id: ADDON_ID + '.streamup.details',
  version: '1.3.1',
  name: 'ČSFD – StreamUp filmografia (detail test)',
  types: ['series'],
  catalogs: [{ ...streamUpPeopleCatalog, type: 'series' }],
  resources: [
    'catalog',
    { name: 'meta', types: ['series'], idPrefixes: [streamUpPersonPrefix] },
    { name: 'stream', types: ['series'], idPrefixes: ['csfd-streamup-video:'] }
  ],
  idPrefixes: [streamUpPersonPrefix]
};

function streamUpPersonCard(person, prefix, biography = false) {
  const personId = person.id.split(':').pop();
  return {
    id: prefix + personId + (biography ? ':info' : ''),
    type: 'movie',
    name: person.name,
    poster: person.poster,
    posterShape: 'poster',
    description: person.description,
    ...(biography ? {} : { collection: { items: [] } })
  };
}

function streamUpFilmography(person) {
  const credits = new Map(person.credits
    .filter(credit => /^tt[0-9]{7,}$/.test(credit.id) && credit.ids?.imdb === credit.id)
    .map(credit => [credit.id, credit]));
  return [...credits.values()];
}

function streamUpImdbUrl(credit) {
  return `https://www.imdb.com/title/${credit.id}/`;
}

function streamUpCreditLabel(credit) {
  return credit.releaseInfo ? `${credit.name} (${credit.releaseInfo})` : credit.name;
}

async function streamUpPersonDetail(person, section, prefix) {
  const card = streamUpPersonCard(person, prefix);
  const info = {
    id: `${card.id}:info`,
    type: 'movie',
    name: 'O osobe',
    poster: card.poster,
    posterShape: card.posterShape
  };
  if (section === 'info') {
    return {
      ...info,
      name: person.name,
      background: person.background,
      description: person.description,
      links: person.links
    };
  }
  const credits = streamUpFilmography(person);
  const roles = await getPersonCreditRoles(person.id);
  const bySection = role => credits.filter(credit => roles[role].has(`${credit.type}:${credit.ids.tmdb}`));
  const toItem = ({ id, type, name, poster, background, description, releaseInfo }) => ({
    id, type, name, poster, background, description, releaseInfo
  });
  const selected = section ? bySection(section) : credits;
  const sections = Object.entries(streamUpCreditSections)
    .filter(([role]) => bySection(role).length)
    .map(([role, name]) => ({
      ...card,
      id: `${card.id}:${role}`,
      name,
      description: person.name
    }));
  return {
    ...card,
    ...(section ? { id: `${card.id}:${section}`, name: `${person.name} – ${streamUpCreditSections[section]}` } : {}),
    background: person.background,
    collection: { items: section ? selected.map(toItem) : [...sections, info] },
    links: selected.map(credit => ({
      name: streamUpCreditLabel(credit),
      category: 'Filmografia',
      url: streamUpImdbUrl(credit)
    }))
  };
}

function escapeHtml(text) {
  const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(text).replace(/[&<>"']/g, character => escaped[character]);
}

function personSearchResults(people, baseUrl) {
  if (!['/nuvio', '/streamup'].includes(baseUrl)) return people;
  return people.map(person => ({ ...person, id: person.id.replace(/^tmdb:/, 'person:') }));
}

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Cache-Control', 'public, max-age=300');
  next();
});
app.use(express.json());

function parseExtra(raw = '') {
  const out = {};
  if (!raw) return out;
  for (const part of String(raw).split('&')) {
    const [key, value = ''] = part.split('=');
    if (key) out[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '));
  }
  return out;
}

function knownCatalog(type, id) {
  return catalogs.some(c => c.type === type && c.id === id);
}

function parseSkip(value) {
  const skip = Number.parseInt(String(value ?? '0'), 10);
  return Number.isFinite(skip) && skip > 0 ? skip : 0;
}

function toFilmographyCatalogMeta(meta) {
  const clean = toPublicMeta(meta);
  if (!clean) return clean;
  const n = Number(clean.imdbRating);
  const rating = clean.imdbRating != null && clean.imdbRating !== '' && Number.isFinite(n) ? n.toFixed(1) : null;
  const year = String(clean.releaseInfo || '').trim() || null;
  const labels = [year, rating ? `⭐ ${rating}` : null].filter(Boolean);
  return { ...clean, releaseInfo: labels.length ? labels.join(' • ') : clean.releaseInfo };
}

async function catalogResponse(type, id, extra, baseUrl) {
  if (baseUrl === '/nuvio-hybrid') {
    const catalog = nuvioHybridFilmographyCatalogs.find(row => row.type === type && row.id === id);
    if (catalog) {
      const query = String(extra.search || '').trim();
      const [match] = query ? await searchPeople(query, 1) : [];
      if (!match) return { metas: [] };
      const [person, roles] = await Promise.all([getPersonMeta(match.id), getPersonCreditRoles(match.id)]);
      if (!person) return { metas: [] };
      const skip = parseSkip(extra.skip);
      return {
        metas: streamUpFilmography(person)
          .filter(credit => credit.type === type && roles[catalog.role].has(`${type}:${credit.ids.tmdb}`))
          .slice(skip, skip + FILMOGRAPHY_PAGE_SIZE)
          .map(({ id, type, name, poster, background, description, releaseInfo }) => ({
            id, type, name, poster, background, description, releaseInfo
          }))
      };
    }
  }
  if (baseUrl === '/streamup' || baseUrl === '/nuvio-hybrid') {
    const hybrid = baseUrl === '/nuvio-hybrid';
    const selectedCatalog = (hybrid ? nuvioHybridManifest : streamUpManifest).catalogs
      .find(catalog => catalog.type === type && catalog.id === id);
    const q = String(extra.search || '').trim();
    if (!selectedCatalog || !q) return { metas: [] };
    const prefix = hybrid ? nuvioHybridPrefix : streamUpPersonPrefix;
    const biography = !hybrid && id === streamUpBiographyCatalog.id;
    return { metas: (await searchPeople(q, 8)).map(person => streamUpPersonCard(person, prefix, biography)) };
  }
  if (baseUrl === '/streamup-detail' && type === 'series' && id === 'csfd-streamup-people') {
    const q = String(extra.search || '').trim();
    if (!q) return { metas: [] };
    const people = await searchPeople(q, 8);
    return { metas: people.map(p => ({ id: 'csfd-streamup-person:' + p.id.replace(/^(tmdb:|person:)/, ''), type: 'series', name: p.name, poster: p.poster, description: p.description })) };
  }
  if (['/arc-test', '/arc-hybrid', '/actor-profile', '/nuvio'].includes(baseUrl) && type === 'movie' && (baseUrl !== '/arc-test' ? id === 'csfd-hybrid-people' : id === 'csfd-arc-people')) {
    const clean = ['/actor-profile', '/nuvio'].includes(baseUrl);
    const q = String(extra.search || '').trim();
    if (!q) return { metas: [] };
    const people = await searchPeople(q, 8);
    const rows = await Promise.all(people.map(async p => {
      const personId = Number(p.id.replace(/^(tmdb:|person:)/, ''));
      if (clean) return { id: 'csfd-person:' + personId, type: 'movie', name: p.name, poster: p.poster, description: p.description, cast: [p.name], app_extras: { cast: [{ name: p.name, character: 'Otvoriť filmografiu', photo: p.poster, tmdbId: personId }] } };
      const credits = await getPersonCredits('person:' + personId).catch(() => []);
      const anchor = credits.filter(c => c.type === 'movie' && c.character && c.year && Number(c.year) <= new Date().getFullYear())
        .sort((a,b) => b.popularity - a.popularity)[0];
      if (!anchor) return null;
      const film = await getMetaById('movie', 'tmdb:movie:' + anchor.tmdbId).catch(() => null);
      const imdb = [film?.imdb_id, film?.ids?.imdb, film?.id].find(v => /^tt\d+$/.test(String(v || '')));
      if (baseUrl === '/arc-hybrid' && !imdb) return null;
      const id = baseUrl === '/arc-hybrid' ? 'csfd-person:' + personId : imdb || 'tmdb:' + anchor.tmdbId;
      const cast = [{ name: p.name, character: 'Otvoriť filmografiu', photo: p.poster, tmdbId: personId }];
      return { id, type: 'movie', name: p.name, poster: p.poster,
        ...(baseUrl === '/arc-hybrid' ? { cast: [p.name], app_extras: { cast }, behaviorHints: { tmdbPersonId: personId, nuvioPerson: true } } : {}),
        description: baseUrl === '/arc-hybrid' ? p.description : 'Otvorte film ' + anchor.name + ' a vyberte herca v obsadení.',
        ...(imdb ? { imdb_id: imdb } : {}) };
    }));
    const metas = [...new Map(rows.filter(Boolean).map(row => [row.id, row])).values()];
    return { metas };
  }
  if (!knownCatalog(type, id)) return { metas: [] };
  const q = String(extra.search || '').trim();
  if (!q) return { metas: [] };

  const started = Date.now();
  if (type === 'person') {
    const rows = await searchPeople(q, 20);
    console.log(`[people-search] q=${JSON.stringify(q)} count=${rows.length} ms=${Date.now() - started}`);
    return { metas: personSearchResults(rows, baseUrl) };
  }

  let category = 'main';
  let forcedRole = null;

  if (id === 'csfd-person-special-movies' || id === 'csfd-person-documentary-series') category = 'special';
  if (id === 'csfd-person-creator-movies' || id === 'csfd-person-creator-series') {
    category = 'creator';
    forcedRole = 'creator';
  }
  if (id === 'csfd-person-upcoming-movies' || id === 'csfd-person-upcoming-series') category = 'upcoming';

  const rows = await searchFilmography(q, type, category, forcedRole);
  const skip = parseSkip(extra.skip);
  const metas = rows
    .slice(skip, skip + FILMOGRAPHY_PAGE_SIZE)
    .map(toFilmographyCatalogMeta);

  console.log(`[filmography-search] type=${type} category=${category} q=${JSON.stringify(q)} skip=${skip} count=${metas.length} total=${rows.length} ms=${Date.now() - started}`);
  return { metas };
}

app.get('/', (_req, res) => res.type('html').send('<!doctype html><html lang="sk"><body><h1>ČSFD – osoby a filmografia</h1><p>Rýchle fuzzy vyhľadávanie osôb a 8 posterových filmografických katalógov.</p><a href="/nuvio/manifest.json">Nuvio manifest</a></body></html>'));
addonRoutes.get('/manifest.json', (req, res) => res.json(req.baseUrl === '/nuvio-hybrid' ? nuvioHybridManifest : req.baseUrl === '/streamup-detail' ? streamUpDetailManifest : req.baseUrl === '/streamup' ? streamUpManifest : req.baseUrl === '/actor-profile' ? cleanHybridManifest : req.baseUrl === '/arc-hybrid' ? hybridManifest : req.baseUrl === '/arc-test' ? arcManifest : req.baseUrl === '/nuvio' ? nuvioManifest : manifest));
addonRoutes.get('/catalog/:type/:id.json', async (req, res, next) => {
  try {
    res.json(await catalogResponse(req.params.type, req.params.id, req.query, req.baseUrl));
  } catch (e) {
    next(e);
  }
});
addonRoutes.get('/catalog/:type/:id/:extra.json', async (req, res, next) => {
  try {
    res.json(await catalogResponse(req.params.type, req.params.id, parseExtra(req.params.extra), req.baseUrl));
  } catch (e) {
    next(e);
  }
});

addonRoutes.get('/meta/:type/:id.json', async (req, res, next) => {
  try {
    if (req.baseUrl === '/streamup' || req.baseUrl === '/nuvio-hybrid') {
      const hybrid = req.baseUrl === '/nuvio-hybrid';
      const match = (hybrid ? nuvioHybridPersonId : streamUpPersonId).exec(req.params.id);
      const person = req.params.type === 'movie' && match ? await getPersonMeta('person:' + match[1]) : null;
      return res.json({ meta: person ? await streamUpPersonDetail(person, match[2], hybrid ? nuvioHybridPrefix : streamUpPersonPrefix) : null });
    }
    if (req.baseUrl === '/streamup-detail' && req.params.type === 'series' && /^csfd-streamup-person:\d+$/.test(req.params.id)) {
      const personId = req.params.id.split(':')[1];
      const p = await getPersonMeta('person:' + personId);
      if (!p) return res.json({ meta: null });
      const credits = (p.credits || []).slice(0, 100);
      return res.json({ meta: { id: req.params.id, type: 'series', name: p.name, poster: p.poster, background: p.background, description: p.description, videos: credits.map((c,i) => ({ id: req.baseUrl === '/streamup-detail' ? 'csfd-streamup-video:' + c.type + ':' + c.id : c.id, ...(req.baseUrl === '/streamup-detail' ? { externalUrl: 'stremio:///detail/' + c.type + '/' + encodeURIComponent(c.id), links: [{ name: c.name, category: 'Detail', url: 'stremio:///detail/' + c.type + '/' + encodeURIComponent(c.id) }] } : {}), title: c.name, name: c.name, season: 1, episode: i+1, thumbnail: c.poster || c.background, overview: c.description, description: c.description, ...(c.released ? { released: c.released } : {}) })) } });
    }

    if (['/arc-hybrid', '/actor-profile', '/nuvio'].includes(req.baseUrl) && req.params.type === 'movie' && /^csfd-person:/.test(req.params.id)) {
      const match = /^csfd-person:(\d+)(?::(tt\d+))?$/.exec(req.params.id);
      if (!match) return res.json({ meta: null });
      const [, personId, legacyImdb] = match;
      const person = await getPersonMeta('person:' + personId);
      if (!person) return res.json({ meta: null });
      const credits = await getPersonCredits('person:' + personId);
      const anchor = credits.filter(c => c.type === 'movie' && c.character && c.year && Number(c.year) <= new Date().getFullYear()).sort((a,b) => b.popularity - a.popularity)[0];
      const film = anchor ? await getMetaById('movie', 'tmdb:movie:' + anchor.tmdbId).catch(() => null) : null;
      const imdb = legacyImdb || [film?.imdb_id, film?.ids?.imdb, film?.id].find(v => /^tt\d+$/.test(String(v || '')));
      const related = (person.credits || []).slice(0, 100).map(c => ({ id: c.id, type: c.type, name: c.name, poster: c.poster, background: c.background, description: c.description, releaseInfo: c.releaseInfo }));
      const cast = [{ name: person.name, character: 'Otvoriť filmografiu', photo: person.poster, tmdbId: Number(personId) }];
      return res.json({ meta: {
        id: req.params.id, type: 'movie', name: person.name, poster: person.poster,
        background: person.background, description: person.description, ...(['/actor-profile', '/nuvio'].includes(req.baseUrl) ? {} : (imdb ? { imdb_id: imdb } : {})),
        cast: [person.name], moreLikeThis: related, recommendations: related, similar: related,
        app_extras: { ...person.app_extras, cast, moreLikeThis: related },
        behaviorHints: { ...person.behaviorHints, tmdbPersonId: Number(personId) }
      } });
    }
    if (req.baseUrl === '/arc-test' && ['movie', 'other'].includes(req.params.type) && /^(csfd-person:|person:)/.test(req.params.id)) {
      const person = await getPersonMeta(req.params.id.replace(/^csfd-person:/, 'person:'));
      if (!person) return res.json({ meta: null });
      const tmdbId = Number(String(req.params.id).replace(/^(csfd-person:|person:|tmdb:)/, ''));
      const cast = [{ name: person.name, character: 'Otvoriť filmografiu', photo: person.poster, tmdbId }];
      return res.json({ meta: {
        ...person, id: req.params.id, type: req.params.type, videos: [], cast: [person.name],
        app_extras: { ...person.app_extras, cast }
      } });
    }
    if (req.params.type === 'person') {
      return res.json({ meta: await getPersonMeta(req.params.id) });
    }
    if (!['movie', 'series'].includes(req.params.type)) return res.json({ meta: null });
    res.json({ meta: await getMetaById(req.params.type, req.params.id) });
  } catch (e) {
    next(e);
  }
});

addonRoutes.get('/people/search.json', async (req, res, next) => {
  try {
    const q = String(req.query.search || req.query.q || '').trim();
    res.json({ people: q ? personSearchResults(await searchPeople(q, 20), req.baseUrl) : [] });
  } catch (e) {
    next(e);
  }
});
addonRoutes.get('/people/:id.json', async (req, res, next) => {
  try {
    res.json({ person: await getPersonMeta(req.params.id) });
  } catch (e) {
    next(e);
  }
});
addonRoutes.get('/people/:id/credits.json', async (req, res, next) => {
  try {
    res.json({
      personId: String(req.params.id).replace(/^person:/, ''),
      credits: await getPersonCredits(req.params.id)
    });
  } catch (e) {
    next(e);
  }
});

addonRoutes.get('/filmografia/:id', async (req, res, next) => {
  if (req.baseUrl !== '/streamup') return next();
  try {
    const person = await getPersonMeta('person:' + req.params.id);
    if (!person) return res.sendStatus(404);
    const name = escapeHtml(person.name);
    const credits = streamUpFilmography(person);
    const list = credits.length
      ? '<ul>' + credits.map(credit => `<li><a href="${streamUpImdbUrl(credit)}">${escapeHtml(streamUpCreditLabel(credit))}</a></li>`).join('') + '</ul>'
      : '<p>Žiadne tituly s dostupným IMDb ID.</p>';
    res.type('html').send(`<!doctype html><html lang="sk"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${name} – filmografia</title>
      <style>
        :root { color-scheme: light dark; font: 1rem/1.5 system-ui; }
        body { max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
        ul { list-style: none; padding: 0; }
        li { border-bottom: 1px solid GrayText; }
        a { display: block; padding: .75rem 0; }
      </style>
      <main><h1>${name} – filmografia</h1>${list}</main></html>`);
  } catch (error) {
    next(error);
  }
});

addonRoutes.get('/stream/:type/:id.json', (req, res, next) => {
  if (req.baseUrl !== '/streamup-detail') return next();
  const match = /^csfd-streamup-video:(movie|series):(.+)$/.exec(req.params.id);
  if (!match) return res.json({ streams: [] });
  return res.json({ streams: [{ name: 'Otvoriť detail', title: 'Otvoriť detail filmu alebo seriálu', externalUrl: 'stremio:///detail/' + match[1] + '/' + encodeURIComponent(match[2]) }] });
});
app.use('/streamup-detail', addonRoutes);
app.use('/streamup', addonRoutes);
app.use('/actor-profile', addonRoutes);
app.use('/nuvio', addonRoutes);
app.use('/nuvio-hybrid', addonRoutes);
// Legacy root addon and experimental manifests are no longer exposed.

app.get('/health', async (_req, res) => {
  const configured = Boolean(process.env.TMDB_API_KEY || process.env.TMDB_READ_ACCESS_TOKEN);
  const tmdb = configured ? await probeTmdb() : { ok: false, message: 'TMDB credentials are not configured' };
  res.json({
    ok: true,
    addon: manifest.name,
    version: ADDON_VERSION,
    tmdbConfigured: configured,
    tmdb,
    peopleEnabled: true,
    richPersonProfiles: true,
    compactPersonProfile: true,
    fuzzySearchVersion: 2,
    parallelPersonSearch: true,
    personSearchCacheHours: 12,
    personFilmographyCatalogs: true,
    popularPersonCatalogs: false,
    upcomingPersonCatalogs: true,
    standardFilmographyMediaIds: true,
    filmographyPagination: true,
    filmographyPageSize: FILMOGRAPHY_PAGE_SIZE,
    filmographyRatingSource: 'TMDB',
    catalogCount: catalogs.length,
    catalogs: catalogs.map(c => c.id),
    at: new Date().toISOString()
  });
});

app.get('/stats', (_req, res) => res.json({
  ok: true,
  cache: cacheStats(),
  richPersonProfiles: true,
  compactPersonProfile: true,
  fuzzySearchVersion: 2,
  parallelPersonSearch: true,
  popularPersonCatalogs: false,
  upcomingPersonCatalogs: true,
  catalogs: catalogs.length,
  catalogIds: catalogs.map(c => c.id)
}));

app.use((err, req, res, _next) => {
  const status = err.response?.status || 500;
  const detail = err.response?.data?.status_message || err.message;
  console.error('[error]', req.method, req.originalUrl, status, detail);
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: 'Addon request failed', detail });
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  app.listen(PORT, '0.0.0.0', () => console.log(`[startup] ${manifest.name} v${ADDON_VERSION} listening on ${PORT}`));
}
