// Looks words up in Wiktionary and returns them in the card format of anki-flashcards/SKILL.md.
// English meanings come from Simple English Wiktionary when it has the word, German ones from English Wiktionary.

const TYPES = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'interjection', 'determiner', 'numeral',
  'article', 'particle', 'phrase', 'idiom', 'contraction', 'participle', 'prepositional phrase', 'auxiliary verb', 'expression', 'proper noun'];
const SECTIONS = { English: 'en', German: 'de' };
const UNUSUAL = /obsolete|archaic|dated|rare|vulgar|slang|offensive|derogatory|poetic|euphemistic|historical|dialect|regional|nonstandard|uncommon/i;
const FORM = /^The (?:past tense|past participle|past tense and past participle|plural(?: form)?|present participle|third-person singular)(?: form)? of (?:the \w+ )?\**([\w-]+)\**(?=[.;]|$)/i;
const ARTICLES = { m: 'der', f: 'die', n: 'das', p: 'die' };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const pages = new Map();

export class ConnectionError extends Error {}

/** The parsed page, or null if the dictionary has no such page. */
async function page(site, word) {
  const key = `${site}:${word}`;
  if (pages.has(key)) return pages.get(key);
  const query = new URLSearchParams({ action: 'parse', page: word, prop: 'text', format: 'json', formatversion: 2, redirects: 1, disableeditsection: 1, origin: '*' });
  for (let attempt = 0; ; attempt++) {
    let response;
    try { response = await fetch(`https://${site}.wiktionary.org/w/api.php?${query}`); } catch { throw new ConnectionError(); }
    if (response.ok) {
      const data = await response.json();
      const result = data.parse ? new DOMParser().parseFromString(data.parse.text, 'text/html').querySelector('.mw-parser-output') : null;
      pages.set(key, result);
      return result;
    }
    if (attempt === 3) throw new ConnectionError();
    await wait(1500 * (attempt + 1)); // Wiktionary asks for a pause when there are many words
  }
}

/** Plain text of a node; bold becomes **bold**. */
function text(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('b').forEach((bold) => { if (bold.textContent.trim()) bold.textContent = `**${bold.textContent.trim()}**`; });
  return copy.textContent.replace(/\*{4,}/g, '').replace(/\s+/g, ' ').replace(/ ([.,;:!?)])/g, '$1').trim();
}

function example(item) {
  const found = [];
  item.querySelectorAll('.h-usage-example').forEach((box) => {
    const original = box.querySelector('.e-example');
    if (original) found.push({ text: text(original), english: box.querySelector('.e-translation') ? text(box.querySelector('.e-translation')).replaceAll('**', '') : '' });
  });
  if (!found.length) item.querySelectorAll('dl > dd > i:first-child').forEach((line) => found.push({ text: text(line), english: '' }));
  return found.find((one) => one.text.length <= 110) ?? null;
}

function meanings(list) {
  return [...list.children].flatMap((item) => {
    const nested = [...item.children].filter((child) => child.tagName === 'OL');
    const copy = item.cloneNode(true);
    const labels = [...copy.querySelectorAll('.usage-label-sense .label-content')].map(text).join(', ').replaceAll('**', '');
    const form = copy.querySelector('.form-of-definition .form-of-definition-link .mention');
    copy.querySelectorAll('ol, ul, dl, sup, style, .usage-label-sense, .nyms, .maintenance-line').forEach((part) => part.remove());
    const definition = text(copy).replace(/^\((?:(?:un)?countable|(?:in|di)?transitive|usually|often|and|or|&|[ ,;/])+\) */i, '');
    const own = item.cloneNode(true);
    own.querySelectorAll('ol').forEach((part) => part.remove());
    const meaning = { definition, labels, formOf: form ? form.textContent.trim() : '', example: example(own) };
    meaning.unusual = UNUSUAL.test(labels) || Boolean(form);
    return [...(definition ? [meaning] : []), ...nested.flatMap(meanings)];
  });
}

/** { label: [forms] } from a line such as "Apfel m (strong, genitive Apfels, plural Äpfel)". */
function headword(line) {
  const forms = {};
  let label = '';
  line.querySelectorAll('i, b').forEach((part) => {
    if (part.closest('.headword')) return;
    const value = part.textContent.trim();
    if (part.tagName === 'I') { if (value !== 'or') label = value; } else if (label) (forms[label] ??= []).push(value);
  });
  return { forms, gender: line.querySelector('.gender')?.textContent.trim()[0], plain: line.textContent };
}

/** The sounds in a pronunciation section: written ones such as /haʊs/ and recordings. */
function sounds(node) {
  const about = (label) => ({ american: /\b(US|General American|GenAm)\b/.test(label), label });
  const written = [...node.querySelectorAll('li')].flatMap((item) => {
    const sound = item.querySelector(':scope > .IPA')?.textContent.match(/\/[^/]+\//)?.[0];
    return sound ? [{ sound: sound.replace(/[.͡]/g, '').replaceAll('ɹ', 'r'), ...about(item.textContent) }] : [];
  });
  const recorded = [...node.querySelectorAll('.audiotable')].flatMap((table) => {
    const sources = [...table.querySelectorAll('source')];
    const address = (sources.find((one) => one.type === 'audio/mpeg') ?? sources[0])?.getAttribute('src');
    if (!address) return [];
    const url = new URL(address, 'https://en.wiktionary.org').href.split('?')[0], parts = url.split('/');
    const file = decodeURIComponent(parts.includes('transcoded') ? parts.at(-2) : parts.at(-1));
    return [{ url, file, site: 'en.wiktionary.org', ...about(table.textContent) }];
  });
  return { written, recorded };
}

/** The best sound for a word type: "record" sounds different as a noun and as a verb. Then American, then the first. */
function best(list, type) {
  const score = ({ american, label }) => (american ? 1 : 0) + (new RegExp(`\\b${type}\\b`, 'i').test(label) ? 4 : /\b(noun|verb|adjective|adverb)\b/i.test(label) ? -4 : 0);
  return [...list].sort((a, b) => score(b) - score(a))[0];
}

/** All entries on a page: { en: [...], de: [...] }. Simple English Wiktionary has no language headings. */
function entries(root, only) {
  const found = { en: [], de: [] };
  let language = only, entry = null, section = null;
  const sections = { en: [], de: [] };
  for (const node of root?.children ?? []) {
    const title = node.matches('.mw-heading') ? node.querySelector('h2, h3, h4, h5, h6') : null;
    if (title) {
      const name = title.textContent.trim();
      if (title.tagName === 'H2' && !only) language = SECTIONS[name];
      const type = name.toLowerCase().replace(/ \d+$/, '');
      section = language && type === 'pronunciation' ? { written: [], recorded: [] } : null;
      if (section) sections[language].push(section);
      entry = language && TYPES.includes(type) ? { type, line: null, meanings: [], sounds: sections[language].at(-1) } : null;
      if (entry) found[language].push(entry);
    } else if (section) {
      const { written, recorded } = sounds(node);
      section.written.push(...written);
      section.recorded.push(...recorded);
    } else if (entry) {
      const line = node.querySelector('.headword-line');
      if (line && !entry.line) entry.line = headword(line);
      if (node.tagName === 'OL' && !entry.meanings.length) entry.meanings = meanings(node);
    }
  }
  for (const code of ['en', 'de']) {
    found[code] = found[code].filter((one) => one.meanings.length);
    for (const one of found[code]) one.sounds ??= sections[code][0] ?? { written: [], recorded: [] };
  }
  return found;
}

const pick = (forms, test) => Object.entries(forms).find(([label]) => test.test(label))?.[1];

function grammar(language, word, { type, line }) {
  if (!line) return '';
  const { forms, plain } = line;
  if (language === 'de') {
    if (type === 'noun') {
      if (line.gender === 'p') return 'plural only';
      const plural = pick(forms, /^plural$/);
      return plural ? `die ${plural[0]}` : /no plural/.test(plain) ? 'no plural' : '';
    }
    if (type === 'verb') {
      const parts = [/third-person singular present/, /^past tense/, /^past participle/].map((test) => pick(forms, test)?.[0]);
      const helper = (pick(forms, /^auxiliary/) ?? []).map((one) => ({ haben: 'hat', sein: 'ist' })[one]).filter(Boolean).join('/');
      return parts.every(Boolean) ? `${parts[0]}, ${parts[1]}, ${helper} ${parts[2]}` : '';
    }
  }
  if (language === 'en' && type === 'noun') {
    const plural = pick(forms, /^plural$/)?.[0];
    return plural && ![`${word}s`, `${word}es`, word.replace(/y$/, 'ies')].includes(plural) ? `plural: ${plural}` : '';
  }
  if (language === 'en' && type === 'verb') {
    const parts = [/third-person singular/, /simple past/, /past participle/].map((test) => pick(forms, test)?.[0]);
    return parts.every(Boolean) ? parts.join(', ') : '';
  }
  const steps = [/^comparative/, /^superlative/].map((test) => pick(forms, test)?.[0]);
  return steps.every(Boolean) ? steps.join(', ') : '';
}

/** Turn dictionary entries into cards, one per word type. */
function cards(language, word, full, simple) {
  const usable = (simple?.length ? simple : full).filter((entry, i, all) => entry.type !== 'proper noun' || all.every((one) => one.type === 'proper noun'));
  const site = simple?.length ? 'simple' : 'en';
  const merged = [];
  for (const entry of usable) {
    const known = full.find((one) => one.type === entry.type) ?? entry;
    const article = language === 'de' && entry.type === 'noun' ? ARTICLES[entry.line?.gender] : undefined;
    const same = merged.find((one) => one.entryType === entry.type && one.article === article);
    if (same) { same.meanings.push(...entry.meanings); continue; }
    merged.push({
      language, word, article, entryType: entry.type,
      type: language === 'en' && entry.type === 'verb' && word.includes(' ') ? 'phrasal verb' : entry.type,
      pronunciation: language === 'en' ? (best(known.sounds.written, entry.type) ?? best(entry.sounds.written, entry.type))?.sound ?? '' : '',
      recording: best(known.sounds.recorded, entry.type) ?? best(entry.sounds.recorded, entry.type),
      forms: grammar(language, word, known), meanings: [...entry.meanings],
      source: { name: site === 'simple' ? 'Simple English Wiktionary' : 'Wiktionary', url: `https://${site}.wiktionary.org/wiki/${encodeURIComponent(word.replaceAll(' ', '_'))}` },
    });
  }
  return merged;
}

const flip = (word) => (word[0] === word[0].toUpperCase() ? word[0].toLowerCase() : word[0].toUpperCase()) + word.slice(1);
const useful = (list) => list.some((entry) => entry.type !== 'proper noun');
const basic = (list) => list.some((entry) => entry.type !== 'proper noun' && entry.meanings.some((meaning) => !meaning.formOf));

/**
 * Find a word. `language` is "en", "de" or "auto": a capital letter then means German, if there is such a German word.
 * Returns { word, language, cards, other, from }; `cards` is empty if nothing was found, `other` is the other language that has the word.
 */
export async function lookUp(input, language = 'auto', from = '') {
  const variants = [input, flip(input)];
  let choice = null;
  // Prefer a word with its own meaning (haus → Haus) to one that is only a form of another word (haus → hausen).
  for (const wanted of [basic, useful, (list) => list.length > 0]) {
    for (const word of variants) {
      const found = entries(await page('en', word));
      const order = language !== 'auto' ? [language] : /^\p{Lu}/u.test(word) ? ['de', 'en'] : ['en', 'de'];
      const code = order.find((one) => wanted(found[one]));
      if (code) { choice = { word, code, found }; break; }
    }
    if (choice) break;
  }
  if (!choice) return { word: input, language, cards: [], other: null, from };

  const { word, code, found } = choice;
  const other = code === 'en' ? 'de' : 'en';
  // "Häuser" is only "plural of Haus", so look up "Haus" instead.
  const all = found[code].filter((entry) => entry.type !== 'proper noun').flatMap((entry) => entry.meanings);
  if (!from && all.length && all.every((meaning) => meaning.formOf) && all[0].formOf !== word) return lookUp(all[0].formOf, code, word);

  const simple = code === 'en' ? entries(await page('simple', word), 'en').en : null;
  const base = simple?.map((entry) => entry.meanings.map((one) => one.definition.match(FORM)?.[1])).flat();
  if (!from && base?.length && base.every(Boolean) && base[0] !== word) return lookUp(base[0], code, word);
  return { word, language: code, cards: cards(code, word, found[code], simple), other: useful(found[other]) ? other : null, from };
}
