---
name: anki-flashcards
description: Makes ready-to-import Anki decks (.apkg) from words the user gives. English words get simple English definitions, German words get English translations and definitions, with example sentences, grammar and audio. Use whenever someone asks for Anki cards, flashcards or a vocabulary deck, even with only a short request such as "Anki cards: curious, Haus" or "20 German words about food".
---

# Anki flashcards

Turn a short request into one `.apkg` file that opens in Anki. The user should not have to explain anything else.

Everything is explained in English: English → English, German → English. Never translate into another language unless the user asks.

## Steps

1. Collect the words. The user may give a list, a text to pick words from, or only a topic and a number.
2. Write one card per word in a JSON file, following the rules below.
3. Run the script, which is next to this file:

   ```bash
   python3 scripts/make_deck.py cards.json my-words.apkg
   ```

   Add `--reverse` if the user also wants to practise from meaning to word, and `--tag "chapter 3"` if they name a source or topic.
4. If the script reports a problem, fix the JSON and run it again.
5. Give the user the `.apkg` file and a short table of the words with their meanings, so mistakes are easy to spot. Say that opening the file adds the cards to Anki.

Do not ask questions first unless there is no way to tell which words are wanted. Make a sensible choice and mention it in one line.

## Choosing the language

- Use the language the user names. Otherwise decide from the word: *Haus* is German, *curious* is English. One request can mix both.
- Some words exist in both languages (*Gift*, *Kind*, *also*, *Rat*). Use the other words in the list as a guide and tell the user which one you chose.
- Correct obvious spelling mistakes and say so. If you do not know a word, leave it out and say so. Never invent a meaning.

## Writing the meanings

Write in the style of a learner's dictionary:

- One short definition in common, simple words. Do not use the word itself or a member of its family.
- The most common meaning first. Add a second only if learners really meet it often. Never more than three.
- One natural example per meaning, 6 to 14 words, that makes the meaning clear. Put the word in `**bold**`, also when its form changes.
- For German, give the English translation, a short English definition, and an English translation of every example.

**Write every definition and example yourself.** Do not copy them from Longman or any other dictionary, even if the user asks for "the Longman definition": those texts are protected by copyright. Use the same simple style instead. The script adds a link to the word's Longman page on every English card (Wiktionary for German), so the user can read the original there.

If the user pastes their own definitions, use those as they are.

## Grammar to include

| | `forms` | `note`, only if useful |
| --- | --- | --- |
| English noun | plural only if irregular, or "uncountable" | common partner words |
| English verb | third person, past, past participle | pattern: *put off doing something* |
| English adjective | comparative and superlative if used | preposition: *curious about* |
| German noun | plural with article, or "no plural" | useful fixed phrases |
| German verb | er/sie form, past, perfect with *hat* or *ist* | separable prefix, case it takes: *helfen + dative* |
| German adjective | comparative and superlative | preposition and case |

German nouns also need `article`: `der`, `die` or `das`. The card shows it in blue, red or green. Write the noun without its article in `word`, and start it with a capital letter.

Add `pronunciation` in American IPA for English words when you are sure of it, to match the audio. Leave it out for German, where the audio is enough.

## JSON format

A list of cards. `language`, `word`, `type` and `meanings` are always required.

```json
[
  {
    "language": "en",
    "word": "curious",
    "type": "adjective",
    "pronunciation": "/ˈkjʊriəs/",
    "forms": "more curious, most curious",
    "meanings": [
      {
        "definition": "wanting to know or learn about something",
        "examples": [{ "text": "She was **curious** about how the machine worked." }]
      }
    ],
    "note": "Pattern: curious **about** something."
  },
  {
    "language": "de",
    "word": "Haus",
    "article": "das",
    "type": "noun",
    "forms": "die Häuser",
    "meanings": [
      {
        "translation": "house",
        "definition": "a building that people live in",
        "examples": [
          { "text": "Wir wohnen in einem kleinen **Haus**.", "english": "We live in a small house." }
        ]
      }
    ]
  }
]
```

`tags` is optional: `["food", "A1"]`.

`audio` and `picture` are optional paths to files on this computer, for example `"picture": "photos/house.jpg"`. Use them when the user gives you a recording (mp3) or a picture (jpg, png) for a word. A picture also appears on the front of the reverse card, so it must not show the word. Without `audio`, the device reads the word aloud.

## Good to know

- English and German cards go into separate decks, `Vocabulary::English` and `Vocabulary::German`.
- Importing the same word again updates its card and keeps the learning progress. Keep `word`, `type` and `article` the same for this to work.
- Before you finish, check every article, plural and past form once more. A wrong *der/die/das* is the worst mistake a German card can have.
