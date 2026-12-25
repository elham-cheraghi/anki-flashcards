import { lookUp, ConnectionError } from './dictionary.js';
import { buildDeck } from './deck.js';
import { findPictures, loadMedia, ownPicture } from './media.js';
import { canListen, listen } from './speech.js';

const LIMIT = 40, NAMES = { en: 'English', de: 'German' };
const $ = (id) => document.getElementById(id);
const form = $('search'), results = $('results'), status = $('status'), bar = $('bar'), download = $('download');
const find = form.querySelector('[type=submit]');
let found = []; // what is on the page: [{ word, cards, box, … }]
let search = 0;
const spoken = new Map(); // the language of words that were said, not typed

/** Make an element. Text is always set as text, never as HTML. */
function make(tag, options = {}, ...children) {
  const element = Object.assign(document.createElement(tag), options);
  element.append(...children.filter((child) => child !== null && child !== ''));
  return element;
}
const withBold = (value) => value.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? make('b', { textContent: part }) : part));
const plural = (number, word, many = `${word}s`) => `${number} ${number === 1 ? word : many}`;

function readWords(value) {
  const words = value.split(/[,;\n]+/).map((word) => word.trim().replace(/\s+/g, ' ').replace(/^(der|die|das|to|sich) (?=\S)/i, '').replace(/[.!?]+$/, '')).filter(Boolean);
  return [...new Set(words)];
}

function chosen() {
  return found.flatMap((result) => result.cards.map((card) => {
    const { entryType, pictureRow, ...rest } = card;
    const meanings = card.meanings.filter((meaning) => meaning.chosen).map(({ definition, example }) => ({
      [card.language === 'de' ? 'translation' : 'definition']: definition, examples: example ? [example] : [] }));
    return { ...rest, meanings };
  }).filter((card) => card.meanings.length));
}

function count() {
  const cards = chosen(), words = new Set(cards.map((card) => `${card.language} ${card.word}`)).size;
  bar.hidden = !found.some((result) => result.cards.length);
  $('count').textContent = words ? plural(words, 'word') : 'Pick a meaning';
  download.disabled = !words;
}

function meaningRow(meaning, changed) {
  const box = make('input', { type: 'checkbox', checked: Boolean(meaning.chosen) });
  box.addEventListener('change', () => { meaning.chosen = box.checked; changed(); count(); });
  const example = meaning.example && make('span', { className: 'example' }, ...withBold(meaning.example.text),
    meaning.example.english ? make('span', { textContent: meaning.example.english }) : '');
  return make('label', { className: 'meaning' }, box, make('span', {},
    meaning.unusual && meaning.labels ? make('span', { className: 'tag', textContent: meaning.labels }) : '', ...withBold(meaning.definition), example || ''));
}

let playing;
function soundButton(card) {
  const button = make('button', { type: 'button', className: 'sound', textContent: 'Listen' });
  button.setAttribute('aria-label', `Listen to ${card.word}`);
  button.addEventListener('click', () => {
    playing?.pause();
    playing = new Audio(card.recording.url);
    playing.play().catch(() => { status.textContent = 'This recording could not be played.'; });
  });
  return button;
}

/** The pictures to choose from, shown when the card has at least one meaning. */
function drawPictures(card) {
  card.pictureRow.hidden = !card.meanings.some((meaning) => meaning.chosen);
  const own = make('input', { type: 'file', accept: 'image/*' });
  own.setAttribute('aria-label', `Your own picture for ${card.word}`);
  own.addEventListener('change', async () => {
    if (!own.files[0]) return;
    try {
      card.picture = await ownPicture(own.files[0]);
      card.pictures = [card.picture, ...(card.pictures ?? []).filter((one) => !one.own)];
      drawPictures(card);
    } catch { status.textContent = 'This file could not be opened as a picture.'; }
  });
  card.pictureRow.replaceChildren(...(card.pictures ?? []).map((picture) => {
    const button = make('button', { type: 'button', title: picture.own ? 'Your picture' : `${picture.title}, from Wikipedia` },
      make('img', { src: picture.url, alt: picture.own ? 'Your picture' : `Picture: ${picture.title}` }));
    button.setAttribute('aria-pressed', card.picture === picture);
    button.addEventListener('click', () => {
      card.picture = card.picture === picture ? undefined : picture;
      card.pictureRow.querySelectorAll('button').forEach((one) => one.setAttribute('aria-pressed', one === button && Boolean(card.picture)));
    });
    return button;
  }), make('label', { className: 'own' }, card.pictures?.length ? 'Your own picture' : 'Add your own picture', own));
}

async function addPictures(list) {
  try { await findPictures(list); } catch (error) { console.warn('No pictures', error); return; }
  list.forEach((card) => drawPictures(card));
}

function show(result) {
  const { word, language, cards, other, from, typed } = result;
  if (!cards.length) {
    return make('section', { className: 'word missing' }, make('h2', { textContent: typed }),
      make('p', { textContent: `Not found${NAMES[language] ? ` in ${NAMES[language]}` : ''}. Check the spelling, or try its basic form.` }));
  }
  const top = make('div', { className: 'top' }, make('h2', { textContent: word }));
  if (other) {
    const button = make('button', { type: 'button', className: 'switch', textContent: `Use the ${NAMES[other]} word` });
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const next = prepare(await lookUp(word, other), typed);
        found[found.indexOf(result)] = next;
        next.box = show(next);
        result.box.replaceWith(next.box);
        next.box.querySelector('.switch')?.focus();
        count();
        addPictures(next.cards);
      } catch (error) { fail(error); button.disabled = false; }
    });
    top.append(button);
  }
  const box = make('section', { className: 'word' }, top,
    make('p', { className: 'about', textContent: `${NAMES[language]}${from ? ` · you typed “${from}”` : ''}` }));
  for (const card of cards) {
    card.pictureRow = make('div', { className: 'pictures' });
    const row = (meaning) => meaningRow(meaning, () => drawPictures(card));
    box.append(make('div', { className: 'type' }, make('h3', {}, make('b', { textContent: card.type }), card.article ? ' · ' : '',
      card.article ? make('span', { className: card.article, textContent: card.article }) : '', card.forms ? ` · ${card.forms}` : ''), card.recording ? soundButton(card) : ''));
    const first = card.meanings.filter((meaning) => meaning.shown), rest = card.meanings.filter((meaning) => !meaning.shown);
    box.append(...first.map(row));
    if (rest.length) box.append(make('details', {}, make('summary', { textContent: plural(rest.length, first.length ? 'more meaning' : 'meaning') }), ...rest.map(row)));
    box.append(card.pictureRow);
    drawPictures(card);
  }
  box.append(make('p', { className: 'source' }, 'From ', make('a', { href: cards[0].source.url, target: '_blank', rel: 'noopener', textContent: cards[0].source.name })));
  return box;
}

/** Show the first three usual meanings of each type and choose the very first one. */
function prepare(result, typed) {
  result.typed = typed;
  for (const card of result.cards) card.meanings.filter((meaning) => !meaning.unusual).slice(0, 3).forEach((meaning) => { meaning.shown = true; });
  const all = result.cards.flatMap((card) => card.meanings);
  const first = all.find((meaning) => meaning.shown) ?? all[0];
  if (first) first.chosen = first.shown = true;
  return result;
}

function fail(error) {
  console.error(error);
  status.textContent = error instanceof ConnectionError
    ? 'Wiktionary did not answer. Check your connection and try again in a minute.' : 'Something went wrong. Please try again.';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const all = readWords($('words').value), words = all.slice(0, LIMIT);
  if (!words.length) { status.textContent = 'Type at least one word first.'; $('words').focus(); return; }
  const current = ++search, language = form.elements.language.value;
  found = [];
  results.replaceChildren();
  count();
  find.disabled = true;
  try {
    for (const [i, typed] of words.entries()) {
      status.textContent = `Looking up ${typed} (${i + 1} of ${words.length})`;
      const result = prepare(await lookUp(typed, language === 'auto' ? spoken.get(typed) ?? 'auto' : language), typed);
      if (current !== search) return;
      if (result.cards.length && found.some((one) => one.word === result.word && one.language === result.language)) continue;
      result.box = show(result);
      found.push(result);
      results.append(result.box);
      count();
    }
    addPictures(found.flatMap((result) => result.cards));
    const missing = found.filter((result) => !result.cards.length).length;
    status.textContent = (missing === found.length ? 'No meanings found.' : `Tick the meanings you want on your cards.${missing ? ` ${plural(missing, 'word')} not found.` : ''}`)
      + (all.length > LIMIT ? ` Only the first ${LIMIT} words were used.` : '');
  } catch (error) { fail(error); } finally { find.disabled = false; }
});
$('words').addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) form.requestSubmit(); });

// Speaking: every word that is heard goes into the box, where it can still be corrected.
$('speak').hidden = !canListen;
let stop = null;
const speakers = [...document.querySelectorAll('[data-speak]')];
speakers.forEach((button) => button.addEventListener('click', () => {
  if (stop) { stop(); return; }
  const language = button.dataset.speak, label = button.textContent, box = $('words');
  let heard = 0;
  const finish = (message) => {
    stop = null;
    button.textContent = label;
    button.setAttribute('aria-pressed', 'false');
    speakers.forEach((one) => { one.disabled = false; });
    $('hearing').textContent = message;
  };
  try {
    stop = listen(language, {
      onWord(word) {
        heard++;
        box.value = `${box.value.replace(/[\s,;]+$/, '')}${box.value.trim() ? ', ' : ''}${word}`;
        readWords(word).forEach((one) => spoken.set(one, language));
      },
      onHearing(words) { $('hearing').textContent = words ? `Hearing: ${words}` : 'Listening. Pause after each word.'; },
      onEnd(problem) { finish(problem || (heard ? 'Check the words, then find their meanings.' : 'No words were heard.')); },
    });
  } catch { finish('Listening could not start. Please try again.'); return; }
  button.textContent = 'Stop';
  button.setAttribute('aria-pressed', 'true');
  speakers.forEach((one) => { one.disabled = one !== button; });
  $('hearing').textContent = 'Listening. Pause after each word.';
}));

/** The database library is large, so it is loaded only when somebody makes a deck. */
let tools;
function loadTools() {
  tools ??= (async () => {
    await new Promise((done, failed) => document.head.append(make('script', { src: 'vendor/sql-wasm.js', onload: done, onerror: failed })));
    const [SQL, setup] = await Promise.all([initSqlJs({ locateFile: (file) => `vendor/${file}` }), fetch('note-types.json').then((response) => response.json())]);
    return { SQL, setup };
  })().catch((error) => { tools = undefined; throw error; });
  return tools;
}

download.addEventListener('click', async () => {
  const picked = chosen();
  download.disabled = true;
  status.textContent = 'Getting the sounds and pictures…';
  try {
    const { cards, failed } = await loadMedia(picked);
    const bytes = await buildDeck(cards, { ...await loadTools(), reverse: $('reverse').checked });
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    make('a', { href: url, download: 'my-words.apkg' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = `Your deck is downloaded. Open my-words.apkg to add the cards to Anki.${failed ? ` ${plural(failed, 'sound or picture', 'sounds or pictures')} could not be added.` : ''}`;
  } catch (error) { fail(error); } finally { count(); }
});
