// Build a deck with the website's code: node tests/build_with_site.mjs cards.json out.apkg
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildDeck } from '../docs/deck.js';

const docs = new URL('../docs/', import.meta.url);
const initSqlJs = createRequire(import.meta.url)('../docs/vendor/sql-wasm.js');
const SQL = await initSqlJs({ wasmBinary: readFileSync(new URL('vendor/sql-wasm.wasm', docs)) });
const setup = JSON.parse(readFileSync(new URL('note-types.json', docs)));
const [cards, output] = process.argv.slice(2);
writeFileSync(output, await buildDeck(JSON.parse(readFileSync(cards)), { SQL, setup, reverse: true }));
