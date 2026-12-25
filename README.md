# Anki flashcards

A skill for Claude that turns one short sentence into an Anki deck.

> Anki cards: curious, put off, Haus, ankommen

You get an `.apkg` file. Open it, and the cards are in Anki. No long prompt needed.

![Example cards: front and back of an English card, a German card, and a card in night mode](examples/cards.png)

Everything is explained in English, for people who learn languages through English:

- **English → English:** a short definition in simple words
- **German → English:** a translation and a short definition

## What is on a card

- One to three meanings, each with an example sentence
- Grammar: past forms, plurals, prepositions and separable verbs
- *der*, *die* and *das* in blue, red and green
- The word read aloud by your device
- A link to the word in Longman (English) or Wiktionary (German)

English and German words go into separate decks. If you import a word again, its card is updated and your learning progress stays.

## Install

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

The definitions are written by Claude in the simple style of a learner's dictionary. They are not copied from Longman, whose texts are protected by copyright; the link on each English card opens the original entry. This project is not connected to Longman or Anki.

AI can make mistakes, so look through new cards before you learn them, especially German articles and plurals.

## Without Claude

The script only needs Python 3.9 or newer. Write your cards like [`cards.json`](examples/cards.json), then run:

```bash
python3 anki-flashcards/scripts/make_deck.py examples/cards.json my-words.apkg
```

## Development

```bash
python3 -m unittest discover tests                            # quick tests
uv run --with anki python -m unittest discover tests          # also imports a deck with Anki's own code
sh tests/package.sh                                           # rebuild the ZIP after a change
```
