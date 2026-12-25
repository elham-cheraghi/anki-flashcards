// Build a deck with the website's code: node tests/build_with_site.mjs cards.json out.apkg
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildDeck } from '../docs/deck.js';

const docs = new URL('../docs/', import.meta.url);
const initSqlJs = createRequire(import.meta.url)('../docs/vendor/sql-wasm.js');
const SQL = await initSqlJs({ wasmBinary: readFileSync(new URL('vendor/sql-wasm.wasm', docs)) });
const setup = JSON.parse(readFileSync(new URL('note-types.json', docs)));
const [file, output] = process.argv.slice(2);
const cards = JSON.parse(readFileSync(file));
for (const card of cards) {
  for (const kind of ['audio', 'picture']) if (card[kind]) card[kind] = { bytes: new Uint8Array(readFileSync(card[kind])), type: card[kind].split('.').pop() };
}
writeFileSync(output, await buildDeck(cards, { SQL, setup, reverse: true }));
