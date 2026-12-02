import assert from 'node:assert/strict';
import axios from 'axios';

process.env.TMDB_API_KEY = 'test-only';
const { getPersonMeta, parsePersonId } = await import('../src/people.js');
let active = 0;
let peak = 0;
let requests = 0;
axios.defaults.adapter = async config => {
  requests++;
  let data;
  if (config.url.startsWith('https://www.csfd.cz/')) {
    data = '<html></html>';
  } else if (config.url.endsWith('/search/person')) {
    data = { results: [
      { id: 287, name: 'Brad Pitt', popularity: 100, known_for_department: 'Acting', profile_path: '/brad-pitt.jpg' },
      { id: 288, name: 'Brad Dourif', popularity: 80, known_for_department: 'Acting', profile_path: '/brad-dourif.jpg' }
    ] };
  } else if (config.url.endsWith('/find/tt16311594')) {
    data = { movie_results: [{ id: 911430 }] };
  } else if (config.url.endsWith('/find/tt0000009')) {
    data = { tv_results: [{ id: 9 }] };
  } else if (config.url.endsWith('/combined_credits')) {
    data = { cast: [
      { id: 911430, media_type: 'movie', title: 'F1', release_date: '2025-06-25' },
      { id: 911430, media_type: 'movie', title: 'F1 duplicate' },
      { id: 9, media_type: 'tv', name: 'A series' },
      { id: 10, media_type: 'movie', title: 'Unavailable' },
      { id: 11, media_type: 'tv', name: 'Talk show', genre_ids: [10767] },
      { id: 12, media_type: 'tv', name: 'News', genre_ids: [10763] },
      { id: 13, media_type: 'movie', title: 'Archive', character: 'Himself (archive footage)' },
      { id: 14, media_type: 'movie', title: 'Honorary', character: 'Self' }
    ], crew: [
      { id: 911430, media_type: 'movie', title: 'F1', job: 'Producer' },
      { id: 14, media_type: 'movie', title: 'Actual work', job: 'Director' },
      { id: 15, media_type: 'movie', title: 'Thanks only', job: 'Special Thanks' }
    ] };
  } else if (config.url.endsWith('/person/287')) {
    data = { id: 287, name: 'Brad Pitt', biography: 'Biography', birthday: '1963-12-18', place_of_birth: 'Shawnee', external_ids: { imdb_id: 'nm0000093' } };
  } else {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    if (config.url.endsWith('/movie/10')) throw new Error('Unavailable fixture');
    const tv = config.url.includes('/tv/');
    const id = Number(config.url.split('/').pop());
    data = { id, title: 'F1', name: 'A series',
      overview: 'Full synopsis', release_date: '2025-06-25', runtime: 155,
      poster_path: '/poster.jpg', backdrop_path: '/background.jpg',
      genres: [{ name: 'Drama' }], external_ids: { imdb_id: tv ? 'tt0000009' : id === 911430 ? 'tt16311594' : null },
      credits: { cast: [{ name: 'Brad Pitt' }], crew: [{ job: 'Director', name: 'Joseph Kosinski' }] }
    };
  }
  return { data, status: 200, statusText: 'OK', headers: {}, config };
};
const [person, samePerson] = await Promise.all([getPersonMeta('person:287'), getPersonMeta('person:287')]);
assert.strictEqual(person, samePerson);
const initialRequests = requests;
assert.strictEqual(await getPersonMeta('person:287'), person);
assert.equal(requests, initialRequests, 'warm profiles must not repeat title requests');
assert.equal(person.credits.length, 4);
const movie = person.credits.find(c => c.id === 'tt16311594');
assert.ok(movie);
assert.equal(movie.description, 'Full synopsis');
assert.equal(movie.runtime, '155 min');
assert.deepEqual(movie.cast, ['Brad Pitt']);
assert.deepEqual(movie.director, ['Joseph Kosinski']);
assert.equal(movie.ids.imdb, movie.id);
assert.equal(movie.behaviorHints.defaultVideoId, 'tt16311594');
assert.equal(person.credits.find(c => c.type === 'series').behaviorHints, undefined);
assert.equal(movie.ids.tmdb, '911430');
assert.equal(movie._tmdb, undefined);
assert.ok(person.credits.some(c => c.id === 'tt0000009' && c.type === 'series'));
assert.ok(person.credits.some(c => c.id === 'tmdb:movie:10'));
assert.ok(peak <= 6);
console.log('Person filmography regression test passed');

for (const raw of ['0', '-1', '1.5', '1e3', 'person:1e3', 'person:287junk', 'tmdb:movie:287', '9007199254740992']) {
  assert.equal(parsePersonId(raw), null, raw);
  assert.equal(await getPersonMeta(raw), null);
}
assert.ok(person.credits.some(c => c.id === 'tmdb:movie:14'), 'real crew credit survives excluded cast credit');
assert.equal(person.credits.some(c => ['12', '13', '15'].includes(c.id.split(':').pop())), false);
const canonical = await getPersonMeta('tmdb:287');
assert.equal(canonical.id, 'tmdb:287');
assert.equal(person.id, 'person:287');
assert.strictEqual(canonical.credits, person.credits);
assert.equal(canonical.birthday, '1963-12-18');
assert.equal(canonical.birthPlace, 'Shawnee');
assert.deepEqual(canonical.ids, { tmdb: '287', imdb: 'nm0000093' });

const { app } = await import('../server.js');
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
async function get(path) {
  const response = await fetch(base + path);
  assert.equal(response.status, 200, path);
  return response.json();
}
try {
  for (const prefix of ['', '/arc-test', '/arc-hybrid']) {
    assert.equal((await fetch(base + prefix + '/manifest.json')).status, 404);
  }
  const nuvioManifest = await get('/nuvio/manifest.json');
  assert.equal(nuvioManifest.nuvio.people.idPrefix, 'csfd-person:');
  assert.equal(nuvioManifest.catalogs.length, 9);
  assert.ok(nuvioManifest.catalogs.every(c => c.type !== 'person'));
  for (const prefix of ['/nuvio', '/actor-profile']) {
    const m = await get(prefix + '/manifest.json');
    const people = m.catalogs.find(c => c.id === m.nuvio.people.catalogId);
    assert.equal(people.type, 'movie');
    for (const path of [
      `${prefix}/catalog/movie/${people.id}/search=Brad%20Pitt.json`,
      `${prefix}/catalog/movie/${people.id}.json?search=Brad%20Pitt`
    ]) {
      const { metas } = await get(path);
      assert.equal(metas[0].id, 'csfd-person:287');
      assert.equal(metas[0].type, 'movie');
      assert.equal(metas[0].imdb_id, undefined);
      assert.equal(metas[0].app_extras.cast[0].tmdbId, 287);
      const { meta } = await get(prefix + '/meta/movie/csfd-person%3A287.json');
      assert.equal(meta.type, 'movie');
      assert.equal(meta.id, metas[0].id);
      assert.equal(meta.name, 'Brad Pitt');
      assert.ok(meta.description.includes('Biography'));
      assert.equal(meta.imdb_id, undefined);
      assert.equal(meta.app_extras.cast[0].tmdbId, 287);
    }
  }
  assert.equal((await get('/nuvio/meta/movie/tt16311594.json')).meta.id, 'tt16311594');
  assert.equal((await get('/nuvio/people/search.json?q=Brad%20Pitt')).people[0].id, 'person:287');
  const streamUp = await get('/streamup/manifest.json');
  assert.match(streamUp.id, /\.streamup\.episodes$/);
  assert.equal(streamUp.version, '1.4.4');
  assert.ok(!streamUp.resources.some(resource => resource.name === 'stream' || resource === 'stream'));
  assert.deepEqual(streamUp.types, ['movie']);
  assert.deepEqual(streamUp.catalogs.map(catalog => catalog.id), ['csfd-streamup-people', 'csfd-streamup-filmography']);
  assert.equal((await get('/streamup-detail/manifest.json')).version, '1.3.1');

  for (const search of ['/search=Brad.json', '.json?search=Brad']) {
    const { metas: biographies } = await get('/streamup/catalog/movie/csfd-streamup-people' + search);
    const { metas } = await get('/streamup/catalog/movie/csfd-streamup-filmography' + search);
    assert.deepEqual(biographies.map(person => person.id), metas.map(person => person.id + ':info'));
    assert.ok(biographies.every(person => person.type === 'movie' && !person.collection));
    assert.deepEqual(metas.map(person => person.name).sort(), ['Brad Dourif', 'Brad Pitt']);
    assert.ok(metas.every(person => person.type === 'movie' && person.poster.startsWith('https://image.tmdb.org/')));
    const { meta } = await get('/streamup/meta/movie/' + encodeURIComponent(metas.find(person => person.name === 'Brad Pitt').id) + '.json');
    assert.equal(meta.id, 'csfd-streamup-person:287');
    assert.equal(meta.type, 'movie');
    assert.ok(meta.description.includes('Biography'));
    assert.ok(metas.every(person => person.collection?.items.length === 0));
    assert.deepEqual(meta.collection.items.map(({ id }) => id), ['csfd-streamup-person:287:cast', 'csfd-streamup-person:287:crew', 'csfd-streamup-person:287:info']);
    const { meta: info } = await get('/streamup/meta/movie/' + encodeURIComponent(biographies.find(person => person.name === 'Brad Pitt').id) + '.json');
    assert.equal(info.id, 'csfd-streamup-person:287:info');
    assert.equal(info.name, 'Brad Pitt');
    assert.match(info.description, /Biography/);
    assert.match(info.description, /18\. 12\. 1963/);
    assert.match(info.description, /Shawnee/);
    assert.ok(info.links.some(link => link.url === 'https://www.imdb.com/name/nm0000093/'));
    assert.equal(info.collection, undefined);
    assert.equal(info.videos, undefined);
    const { meta: cast } = await get('/streamup/meta/movie/csfd-streamup-person:287:cast.json');
    assert.deepEqual(cast.collection.items.map(({ id, type }) => [id, type]).sort(), [
      ['tt0000009', 'series'],
      ['tt16311594', 'movie']
    ]);
    assert.ok(cast.collection.items.every(credit => credit.poster));
    const { meta: crew } = await get('/streamup/meta/movie/csfd-streamup-person:287:crew.json');
    assert.deepEqual(crew.collection.items.map(credit => credit.id), ['tt16311594']);
    assert.equal(meta.videos, undefined);
    assert.equal(meta.imdb_id, undefined);
    assert.deepEqual(meta.links.map(link => link.url).sort(), [
      'https://www.imdb.com/title/tt0000009/',
      'https://www.imdb.com/title/tt16311594/'
    ]);
  }
  assert.deepEqual(await get('/streamup/catalog/movie/csfd-streamup-people.json'), { metas: [] });
  assert.deepEqual(await get('/streamup/meta/series/csfd-streamup-person:287.json'), { meta: null });
  assert.deepEqual(await get('/streamup/meta/movie/tt16311594.json'), { meta: null });
  assert.equal((await fetch(base + '/streamup/stream/movie/csfd-streamup-person:287.json')).status, 404);
  const filmography = await fetch(base + '/streamup/filmografia/287');
  assert.equal(filmography.status, 200);
  const html = await filmography.text();
  assert.ok(html.includes('Brad Pitt – filmografia'));
  assert.ok(html.includes('href="https://www.imdb.com/title/tt16311594/"'));
  assert.ok(!html.includes('tmdb:movie:'));
  assert.equal((await fetch(base + '/streamup/filmografia/0')).status, 404);
  const hybrid = await get('/nuvio-hybrid/manifest.json');
  assert.match(hybrid.id, /\.nuvio\.hybrid-test$/);
  assert.equal(hybrid.version, '1.0.1');
  assert.equal(hybrid.catalogs.length, 5);
  for (const [type, role, expected] of [['movie', 'cast-movies', ['tt16311594']], ['movie', 'crew-movies', ['tt16311594']], ['series', 'crew-series', []]]) {
    const path = `/nuvio-hybrid/catalog/${type}/csfd-nuvio-hybrid-${role}/search=Brad%20Pitt.json`;
    assert.deepEqual((await get(path)).metas.map(credit => credit.id), expected);
  }
  assert.notEqual(hybrid.id, nuvioManifest.id);
  const { metas: nuvioHybridPeople } = await get('/nuvio-hybrid/catalog/movie/csfd-nuvio-hybrid-people/search=Brad.json');
  assert.ok(nuvioHybridPeople.some(person => person.id === 'csfd-nuvio-hybrid-person:287'));
  const hybridPath = '/nuvio-hybrid/meta/movie/csfd-nuvio-hybrid-person:287';
  const { meta: hybridProfile } = await get(hybridPath + '.json');
  assert.deepEqual(hybridProfile.collection.items.map(item => item.id), ['cast', 'crew', 'info'].map(role => 'csfd-nuvio-hybrid-person:287:' + role));
  assert.equal((await get(hybridPath + ':crew.json')).meta.collection.items[0].id, 'tt16311594');
  assert.match((await get(hybridPath + ':info.json')).meta.description, /Biography/);
  assert.equal((await get('/streamup/meta/movie/csfd-nuvio-hybrid-person:287.json')).meta, null);
  console.log('StreamUp iOS Hybrid HTTP contract passed');
  console.log('Nuvio and Clean people HTTP contracts passed');
} finally {
  await new Promise(resolve => server.close(resolve));
}
