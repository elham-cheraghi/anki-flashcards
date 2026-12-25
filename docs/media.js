// Recordings and pictures for the cards. Both come from Wikimedia projects, with their author and license.
import { ConnectionError } from './dictionary.js';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function get(url) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try { response = await fetch(url); } catch { throw new ConnectionError(); }
    if (response.ok) return response;
    if (attempt === 2 || response.status === 404) throw new ConnectionError();
    await wait(1500 * (attempt + 1));
  }
}

async function ask(site, titles, options) {
  const query = new URLSearchParams({ action: 'query', titles: titles.join('|'), format: 'json', formatversion: 2, origin: '*', ...options });
  return (await (await get(`https://${site}/w/api.php?${query}`)).json()).query ?? {};
}

/** What to look for on Wikipedia: the word itself, and for German also its English meaning ("house; building" → "house"). */
function topics(card) {
  if (!card.type.endsWith('noun')) return [];
  if (card.language === 'en') return [['en.wikipedia.org', card.word]];
  const meaning = card.meanings[0].definition.replaceAll('**', '').replace(/\(.*?\)|\[.*?\]/g, '').split(/[;,]/)[0].replace(/^(an?|the) /, '').trim();
  return [['de.wikipedia.org', card.word], ...(meaning && meaning.split(' ').length < 4 ? [['en.wikipedia.org', meaning]] : [])];
}

/** Add `pictures` to the cards of nouns: the main picture of the matching Wikipedia articles. */
export async function findPictures(cards) {
  const wanted = cards.map((card) => [card, topics(card)]);
  const found = new Map();
  for (const site of ['en.wikipedia.org', 'de.wikipedia.org']) {
    const titles = [...new Set(wanted.flatMap(([, list]) => list.filter((topic) => topic[0] === site).map((topic) => topic[1])))];
    for (let i = 0; i < titles.length; i += 50) {
      const part = titles.slice(i, i + 50);
      const answer = await ask(site, part, { prop: 'pageimages|pageprops', ppprop: 'disambiguation', piprop: 'thumbnail|name', pithumbsize: 400, pilimit: 50, redirects: 1 });
      const pages = new Map((answer.pages ?? []).map((page) => [page.title, page]));
      for (const title of part) {
        const named = answer.normalized?.find((one) => one.from === title)?.to ?? title;
        const page = pages.get(answer.redirects?.find((one) => one.from === named)?.to ?? named);
        if (page?.thumbnail && !page.pageprops) found.set(`${site}:${title}`, { site, file: page.pageimage, title: page.title, url: page.thumbnail.source.split('?')[0] });
      }
    }
  }
  for (const [card, list] of wanted) {
    const pictures = list.map((topic) => found.get(topic.join(':'))).filter(Boolean);
    card.pictures = pictures.filter((one, i) => pictures.findIndex((other) => other.file === one.file) === i);
  }
}

const plain = (value) => new DOMParser().parseFromString(value ?? '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();

/** { file: { name, url, license } } for files on Wikimedia. */
async function credits(files) {
  const result = new Map();
  for (const site of new Set(files.map((file) => file.site))) {
    const names = [...new Set(files.filter((file) => file.site === site).map((file) => file.file.replaceAll('_', ' ')))];
    for (let i = 0; i < names.length; i += 50) {
      const answer = await ask(site, names.slice(i, i + 50).map((name) => `File:${name}`), { prop: 'imageinfo', iiprop: 'extmetadata|url', iiextmetadatafilter: 'Artist|LicenseShortName' });
      for (const page of answer.pages ?? []) {
        const info = page.imageinfo?.[0], license = plain(info?.extmetadata?.LicenseShortName?.value);
        if (license) result.set(page.title.replace(/^[^:]+:/, ''), { name: plain(info.extmetadata.Artist?.value).slice(0, 60) || 'Wikimedia Commons', url: info.descriptionurl, license });
      }
    }
  }
  return (file) => result.get(file.file.replaceAll('_', ' '));
}

/** Download what the cards need. Returns the cards with file contents, and how many files could not be used. */
export async function loadMedia(cards) {
  const jobs = cards.flatMap((card) => [['audio', card.recording], ['picture', card.picture]].filter(([, file]) => file).map(([kind, file]) => ({ card, kind, file })));
  const online = jobs.filter((job) => !job.file.bytes);
  const credit = online.length ? await credits(online.map((job) => job.file)) : null;
  let failed = 0;
  const results = new Map(cards.map((card) => { const { recording, picture, pictures, ...rest } = card; return [card, rest]; }));
  const queue = [...jobs];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { card, kind, file } = job;
      try {
        // Without a license the file may not be used, so the card goes without it.
        const source = file.bytes ? null : credit(file);
        if (!file.bytes && !source) throw new Error('no license');
        const bytes = file.bytes ?? new Uint8Array(await (await get(file.url)).arrayBuffer());
        results.get(card)[kind] = { bytes, type: file.type ?? file.url.split('.').pop().toLowerCase(), credit: source };
      } catch { failed++; }
    }
  }));
  return { cards: [...results.values()], failed };
}

/** Make a photo from the visitor's device small enough for a card. It never leaves the browser. */
export async function ownPicture(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 600 / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', .85));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'jpg', url: URL.createObjectURL(blob), own: true };
}
