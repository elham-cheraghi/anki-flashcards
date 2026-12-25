// Builds an Anki file (.apkg) in the browser. The card design and the database layout come from note-types.json,
// which is generated from anki-flashcards/scripts/make_deck.py, so the website and the skill make the same cards.

const escape = (value) => String(value ?? '').trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (value) => escape(value).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const quote = (value) => encodeURIComponent(value).replace(/[!()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const slugs = {
  en: (word) => word.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''),
  de: (word) => word.replaceAll(' ', '_'),
};

async function sha1(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-1', typeof value === 'string' ? new TextEncoder().encode(value) : value));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A name for a sound or picture in Anki that no other file has. */
async function mediaName(card, file) {
  const word = card.word.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `vocabulary-${card.language}-${word}-${(await sha1(file.bytes)).slice(0, 8)}.${file.type}`;
}

function fields(card, language, reverse, names) {
  const word = card.word.trim();
  const article = card.language === 'de' && card.type === 'noun' ? card.article : '';
  const parts = [], cues = [];
  for (const meaning of card.meanings) {
    const head = (hide) => {
      const show = (value) => text(hide && card.language === 'en' ? value.replace(/\*\*.+?\*\*/g, '____') : value);
      return (meaning.translation ? `<div class="translation">${show(meaning.translation)}</div>` : '')
        + (meaning.definition ? `<div class="definition">${show(meaning.definition)}</div>` : '');
    };
    const examples = (meaning.examples ?? []).map((one) =>
      `<div class="example">${text(one.text)}${one.english ? `<span class="english">${text(one.english)}</span>` : ''}</div>`).join('');
    parts.push(`<div class="meaning">${head(false)}${examples}</div>`);
    cues.push(`<div class="meaning">${head(true)}</div>`);
  }
  let links = `<a href="${language.url.replace('{}', quote(slugs[card.language](word)))}">${language.dictionary}</a>`;
  if (card.source) {
    const credit = `<a href="${escape(card.source.url)}">${escape(card.source.name)}</a> (CC BY-SA 4.0)`;
    links = card.source.name === language.dictionary ? credit : `${links} · Meaning: ${credit}`;
  }
  for (const [kind, title] of [['audio', 'Sound'], ['picture', 'Picture']]) {
    const credit = card[kind]?.credit;
    if (credit) links += ` · ${title}: <a href="${escape(credit.url)}">${escape(credit.name)}</a> (${escape(credit.license)})`;
  }
  const sound = names.audio ? `[sound:${names.audio}]` : '', picture = names.picture ? `<div class="picture"><img src="${names.picture}"></div>` : '';
  return [article ? `<span class="${article}">${article}</span> ${text(word)}` : text(word), sound ? '' : article ? `${article} ${word}` : word,
    [text(card.pronunciation), sound].filter(Boolean).join(' '), text(card.type), text(card.forms), picture + parts.join(''), text(card.note), links, picture + cues.join(''), reverse ? 'yes' : ''];
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/** A small ZIP writer: enough for the two files in an .apkg. */
async function zip(files) {
  const chunks = [], directory = [];
  let offset = 0;
  const record = (signature, numbers, name) => {
    const view = new DataView(new ArrayBuffer(4 + numbers.reduce((sum, [size]) => sum + size, 0)));
    view.setUint32(0, signature, true);
    let at = 4;
    for (const [size, value] of numbers) { if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += size; }
    return [new Uint8Array(view.buffer), name];
  };
  for (const [title, bytes] of files) {
    const name = new TextEncoder().encode(title), packed = await deflate(bytes);
    const shared = [[2, 20], [2, 0], [2, 8], [2, 0], [2, 0x5a21], [4, crc32(bytes)], [4, packed.length], [4, bytes.length], [2, name.length], [2, 0]];
    directory.push(...record(0x02014b50, [[2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
    const parts = [...record(0x04034b50, shared, name), packed];
    chunks.push(...parts);
    offset += parts.reduce((sum, part) => sum + part.length, 0);
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const [end] = record(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]);
  return new Uint8Array(await new Blob([...chunks, ...directory, end]).arrayBuffer());
}

/** cards: a list in the format of SKILL.md, with { bytes, type, credit } as `audio` and `picture`. SQL: the loaded sql.js library. setup: the contents of note-types.json. */
export async function buildDeck(cards, { SQL, setup, reverse = false }) {
  const stamp = Date.now(), now = Math.floor(stamp / 1000);
  const used = Object.keys(setup.languages).filter((code) => cards.some((card) => card.language === code));
  const models = {}, decks = {};
  for (const deck of [...setup.decks, ...used.map((code) => setup.languages[code].deck)]) decks[deck.id] = { ...deck, mod: now };
  for (const code of used) models[setup.languages[code].model.id] = { ...setup.languages[code].model, mod: now };
  const conf = { ...setup.conf, nextPos: cards.length + 1, curModel: Object.keys(models)[0] };

  const db = new SQL.Database();
  db.run(setup.schema);
  db.run('INSERT INTO col VALUES (1,?,?,?,11,0,0,0,?,?,?,?,?)', [now, stamp, stamp, ...[conf, models, decks, setup.options, {}].map((one) => JSON.stringify(one))]);
  const media = new Map();
  for (const [i, card] of cards.entries()) {
    const names = {};
    for (const kind of ['audio', 'picture']) if (card[kind]) media.set(names[kind] = await mediaName(card, card[kind]), card[kind].bytes);
    const language = setup.languages[card.language], values = fields(card, language, reverse, names);
    const guid = (await sha1([card.language, card.word.trim(), card.type, card.article ?? ''].join('|'))).slice(0, 16);
    const plain = `${card.language === 'de' && card.type === 'noun' && card.article ? `${card.article} ` : ''}${card.word.trim()}`;
    db.run('INSERT INTO notes VALUES (?,?,?,?,-1,?,?,?,?,0,?)',
      [stamp + i, guid, language.model.id, now, '', values.join('\x1f'), plain, parseInt((await sha1(plain)).slice(0, 8), 16), '']);
    for (let order = 0; order < (reverse ? 2 : 1); order++) {
      db.run('INSERT INTO cards VALUES (?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,?)', [stamp + i * 2 + order, stamp + i, language.deck.id, order, now, i + 1, '']);
    }
  }
  const bytes = db.export();
  db.close();
  const list = JSON.stringify(Object.fromEntries([...media.keys()].map((name, i) => [i, name])));
  return zip([['collection.anki2', bytes], ...[...media.values()].map((file, i) => [String(i), file]), ['media', new TextEncoder().encode(list)]]);
}
