# Anki flashcards

Turn a list of English or German words into an Anki deck. There are two ways:

- **[The website](https://elham-cheraghi.github.io/anki-flashcards/):** type or say your words, pick the meanings and pictures you want, and download the deck. Nothing to install and no AI.
- **The skill for Claude:** write one short sentence, such as `Anki cards: curious, put off, Haus, ankommen`. It writes simpler definitions and an example for every meaning, and can choose words for you.

Both make the same kind of cards in an `.apkg` file. Open it, and the cards are in Anki.

![Example cards: front and back of an English card, a German card, and a card in night mode](examples/cards.png)

Everything is explained in English, for people who learn languages through English:

- **English → English:** a short definition in simple words
- **German → English:** a translation and a short definition

## What is on a card

- The meanings, with example sentences
- Grammar: past forms, plurals, prepositions and separable verbs
- *der*, *die* and *das* in blue, red and green
- The word spoken by a real person if there is a recording, otherwise read aloud by your device
- A picture, if you choose one
- A link to the word in Longman (English) or Wiktionary (German)

English and German words go into separate decks. If you import a word again, its card is updated and your learning progress stays.

## Install the skill

The website works without this.

**Claude app**

1. Download [`anki-flashcards.zip`](anki-flashcards.zip).
2. In Settings → Capabilities, turn on code execution and file creation.
3. Open Customize → Skills, add a skill, and upload the ZIP file. Menu names can differ a little between versions.

**Claude Code**

```bash
git clone https://github.com/elham-cheraghi/anki-flashcards.git
mkdir -p ~/.claude/skills
cp -r anki-flashcards/anki-flashcards ~/.claude/skills/
```

## Things you can say

- `Anki cards: curious, reliable, put off`
- `Make Anki cards for 20 German words about food`
- `Anki cards from this text`, followed by the text
- `German flashcards with reverse cards: Haus, Apfel, lernen`

To see a finished deck first, open [`example.apkg`](examples/example.apkg) in Anki.

## About the definitions

**Website:** meanings and examples come from [Wiktionary](https://en.wiktionary.org) and [Simple English Wiktionary](https://simple.wiktionary.org) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Every card links to its source. If you share a deck, keep these links. Some words have no example, and rare meanings are hidden until you open them.

Recordings come from Wiktionary, and pictures from Wikipedia. Each card names their author and license. You can also use your own pictures, which stay on your device. Speaking works in browsers with speech recognition, such as Chrome, Edge and Safari; the browser may send what you say to its own speech service.

**Skill:** the definitions are written by Claude in the simple style of a learner's dictionary. They are not copied from Longman, whose texts are protected by copyright; the link on each English card opens the original entry. This project is not connected to Longman or Anki.

AI can make mistakes, so look through new cards before you learn them, especially German articles and plurals.

## Make a deck from your own file

The script only needs Python 3.9 or newer. Write your cards like [`cards.json`](examples/cards.json), then run:

```bash
python3 anki-flashcards/scripts/make_deck.py examples/cards.json my-words.apkg
```

## Development

The website is in [`docs`](docs). It has no build step, and uses [sql.js](https://github.com/sql-js/sql.js) (MIT) to write the Anki file.

```bash
python3 -m http.server --directory docs                       # open the website on your computer
python3 -m unittest discover tests                            # quick tests
uv run --with anki python -m unittest discover tests          # also imports a deck with Anki's own code
sh tests/package.sh                                           # rebuild the ZIP and the website's card design after a change
```
