#!/usr/bin/env python3
"""Turn a JSON list of vocabulary cards into an Anki file (.apkg).

    python3 make_deck.py cards.json my-words.apkg

Uses only the Python standard library (3.9 or newer). The JSON format is described in SKILL.md.
"""
import argparse
import hashlib
import html
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from urllib.parse import quote

# To add a language, add one entry here and its grammar rules to SKILL.md.
LANGUAGES = {
    'en': {
        'name': 'English', 'voice': 'en_US', 'model': 1790000000101, 'deck': 1790000000201,
        'dictionary': 'Longman', 'url': 'https://www.ldoceonline.com/dictionary/{}',
        'slug': lambda word: re.sub(r"[^a-z0-9]+", '-', word.lower()).strip('-'),
    },
    'de': {
        'name': 'German', 'voice': 'de_DE', 'model': 1790000000102, 'deck': 1790000000202,
        'dictionary': 'Wiktionary', 'url': 'https://en.wiktionary.org/wiki/{}#German',
        'slug': lambda word: word.replace(' ', '_'),
    },
}
PARENT_DECK = ('Vocabulary', 1790000000200)
ARTICLES = ('der', 'die', 'das')
# Do not add, remove or rename fields: Anki would then skip words that people already have instead of updating them.
# That is why a recording goes into Pronunciation (and Speak stays empty), and a picture into Meanings and Cue.
FIELDS = ['Word', 'Speak', 'Pronunciation', 'Type', 'Forms', 'Meanings', 'Note', 'Dictionary', 'Cue', 'Reverse']

SOUND = '''{{#Pronunciation}}<div class="sound">{{Pronunciation}}</div>{{/Pronunciation}}
{{#Speak}}{{tts %s:Speak}}{{/Speak}}'''
FRONT = '''<div class="word">{{Word}}</div>
''' + SOUND
BACK = '''<div class="word">{{Word}}</div>
<div class="grammar">{{Type}}{{#Forms}} · {{Forms}}{{/Forms}}</div>
<hr id="answer">
{{Meanings}}
{{#Note}}<div class="note">{{Note}}</div>{{/Note}}
<div class="link">{{Dictionary}}</div>'''
CUE = '''{{#Reverse}}{{Cue}}<div class="ask">Say it in %s</div>{{/Reverse}}'''

CSS = '''.card{--bg:#f8f7fc;--text:#1c1a2e;--soft:#5d5975;--line:#dedbea;--accent:#6b4fd8;--der:#2563c4;--die:#c02f5c;--das:#1c7c54;
  max-width:560px;margin:0 auto;padding:28px 22px;background:var(--bg);color:var(--text);font:17px/1.6 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;text-align:left}
.card.nightMode,.card.night_mode,.nightMode .card,.night_mode .card{--bg:#14131f;--text:#eeedf5;--soft:#a9a5bb;--line:#34314a;--accent:#b9a0f4;--der:#8ab4f8;--die:#f29bb4;--das:#7fd6ab}
.word{font:400 42px/1.2 "Iowan Old Style","Palatino Linotype",Georgia,serif;text-align:center}
.der{color:var(--der)}.die{color:var(--die)}.das{color:var(--das)}
.sound,.grammar,.ask{margin-top:8px;color:var(--soft);font-size:15px;text-align:center}
hr{margin:22px 0;border:0;border-top:1px solid var(--line)}
.meaning{margin-bottom:20px}
.translation{font-size:22px;font-weight:600}
.definition{margin-top:2px}
.example{margin-top:10px;padding-left:14px;border-left:2px solid var(--accent);font-style:italic}
.example b{color:var(--accent)}
.english{display:block;color:var(--soft);font-size:15px;font-style:normal}
.picture{margin:0 0 20px;text-align:center}.picture img{max-width:100%;max-height:260px;border-radius:10px}
.note{padding:10px 14px;border:1px solid var(--line);border-radius:8px;font-size:15px}
.link{margin-top:18px;font-size:14px;text-align:center}.link a{color:var(--accent)}
.replay-button svg{width:34px;height:34px}.card>.replay-button,.soundLink{display:block;margin-top:14px;text-align:center}
'''


class CardError(ValueError):
    """A problem in the card list, explained so that it can be fixed."""


def text(value):
    """Escape HTML; **word** becomes bold."""
    return re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', html.escape(str(value or '').strip(), quote=False))


def check(card, where):
    language, word = card.get('language'), str(card.get('word') or '').strip()
    if language not in LANGUAGES:
        raise CardError(f'{where}: "language" must be one of {", ".join(LANGUAGES)}, not {language!r}.')
    if not word:
        raise CardError(f'{where}: "word" is missing.')
    where = f'{where} ({word})'
    if not card.get('type'):
        raise CardError(f'{where}: "type" is missing, for example "noun" or "verb".')
    if language == 'de' and card['type'] == 'noun':
        if card.get('article') not in ARTICLES:
            raise CardError(f'{where}: a German noun needs "article": der, die or das.')
        if word.split()[0].lower() in ARTICLES:
            raise CardError(f'{where}: write the word without its article and put the article in "article".')
        if not card.get('forms'):
            raise CardError(f'{where}: a German noun needs its plural in "forms", or "no plural".')
    meanings = card.get('meanings')
    if not isinstance(meanings, list) or not meanings:
        raise CardError(f'{where}: "meanings" must be a list with at least one meaning.')
    for meaning in meanings:
        if not meaning.get('definition'):
            raise CardError(f'{where}: every meaning needs a "definition" in English.')
        if language != 'en' and not meaning.get('translation'):
            raise CardError(f'{where}: every meaning needs an English "translation".')
        if not meaning.get('examples'):
            raise CardError(f'{where}: every meaning needs at least one example.')
        for example in meaning['examples']:
            if not example.get('text') or (language != 'en' and not example.get('english')):
                raise CardError(f'{where}: every example needs "text"' + ('.' if language == 'en' else ' and its "english" translation.'))


def media_name(card, path):
    """A name for a sound or picture in Anki that no other file has."""
    data = Path(path).read_bytes()
    word = re.sub(r'[^a-z0-9]+', '-', card['word'].lower()).strip('-')
    return f'vocabulary-{card["language"]}-{word}-{hashlib.sha1(data).hexdigest()[:8]}{Path(path).suffix.lower()}'


def build_fields(card, reverse):
    language = LANGUAGES[card['language']]
    word = card['word'].strip()
    article = card.get('article') if card['language'] == 'de' and card['type'] == 'noun' else None
    shown = f'<span class="{article}">{article}</span> {text(word)}' if article else text(word)
    meanings, cues = [], []
    for meaning in card['meanings']:
        head = f'<div class="translation">{text(meaning["translation"])}</div>' if meaning.get('translation') else ''
        head += f'<div class="definition">{text(meaning["definition"])}</div>'
        examples = ''.join(
            f'<div class="example">{text(e["text"])}' + (f'<span class="english">{text(e["english"])}</span>' if e.get('english') else '') + '</div>'
            for e in meaning['examples'])
        meanings.append(f'<div class="meaning">{head}{examples}</div>')
        cues.append(f'<div class="meaning">{head}</div>')
    link = language['url'].format(quote(language['slug'](word), safe="-_'"))
    sound = f'[sound:{media_name(card, card["audio"])}]' if card.get('audio') else ''
    picture = f'<div class="picture"><img src="{media_name(card, card["picture"])}"></div>' if card.get('picture') else ''
    return [
        shown, '' if sound else f'{article} {word}' if article else word, ' '.join(filter(None, [text(card.get('pronunciation')), sound])), text(card['type']), text(card.get('forms')),
        picture + ''.join(meanings), text(card.get('note')), f'<a href="{link}">{language["dictionary"]}</a>', picture + ''.join(cues), 'yes' if reverse else '',
    ]


def make_model(language, now):
    template = lambda name, order, front, back: {
        'name': name, 'ord': order, 'qfmt': front, 'afmt': back, 'bqfmt': '', 'bafmt': '', 'did': None}
    back = BACK + '\n' + SOUND % language['voice']
    return {
        'id': language['model'], 'name': f'Vocabulary ({language["name"]})', 'type': 0, 'mod': now, 'usn': -1, 'sortf': 0,
        'did': language['deck'], 'tags': [], 'vers': [], 'css': CSS, 'latexPre': '', 'latexPost': '',
        'flds': [{'name': name, 'ord': i, 'sticky': False, 'rtl': False, 'font': 'Arial', 'size': 20, 'media': []} for i, name in enumerate(FIELDS)],
        'tmpls': [template('Word → Meaning', 0, FRONT % language['voice'], BACK), template('Meaning → Word', 1, CUE % language['name'], back)],
        'req': [[0, 'any', [0]], [1, 'all', [9]]],
    }


def make_deck(name, deck_id, now):
    return {'id': deck_id, 'name': name, 'mod': now, 'usn': -1, 'desc': '', 'dyn': 0, 'conf': 1, 'collapsed': False, 'browserCollapsed': False,
            'extendNew': 10, 'extendRev': 50, 'newToday': [0, 0], 'revToday': [0, 0], 'lrnToday': [0, 0], 'timeToday': [0, 0]}


SCHEMA = '''
CREATE TABLE col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer,
  conf text, models text, decks text, dconf text, tags text);
CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer,
  csum integer, flags integer, data text);
CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer,
  due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);
CREATE TABLE graves (usn integer, oid integer, type integer);
CREATE INDEX ix_notes_csum ON notes (csum);
CREATE INDEX ix_cards_nid ON cards (nid);
'''
CONF = {'estTimes': True, 'activeDecks': [1], 'sortType': 'noteFld', 'timeLim': 0, 'sortBackwards': False, 'addToCur': True,
        'curDeck': 1, 'newSpread': 0, 'dueCounts': True, 'collapseTime': 1200}
DECK_OPTIONS = {'1': {
    'id': 1, 'name': 'Default', 'mod': 0, 'usn': 0, 'maxTaken': 60, 'autoplay': True, 'timer': 0, 'replayq': True, 'dyn': False,
    'new': {'delays': [1, 10], 'ints': [1, 4, 7], 'initialFactor': 2500, 'order': 1, 'perDay': 20, 'bury': True},
    'rev': {'perDay': 200, 'ease4': 1.3, 'fuzz': 0.05, 'ivlFct': 1, 'maxIvl': 36500, 'bury': True, 'hardFactor': 1.2},
    'lapse': {'delays': [10], 'mult': 0, 'minInt': 1, 'leechFails': 8, 'leechAction': 0}}}


def identity(card):
    """The same word always gets the same id, so importing it again updates the card instead of copying it."""
    key = '|'.join([card['language'], card['word'].strip(), card['type'], card.get('article') or ''])
    return hashlib.sha1(key.encode()).hexdigest()[:16]


def build(cards, output, reverse=False, tag=None):
    """Write the .apkg file and return {language name: number of words}."""
    if not isinstance(cards, list) or not cards:
        raise CardError('The file must contain a list with at least one card.')
    seen = {}
    for i, card in enumerate(cards, 1):
        check(card, f'Card {i}')
        if identity(card) in seen:
            raise CardError(f'Card {i} ({card["word"]}): already in the list as card {seen[identity(card)]}. Put both meanings on one card.')
        seen[identity(card)] = i

    now, stamp = int(time.time()), int(time.time() * 1000)
    used = [code for code in LANGUAGES if any(card['language'] == code for card in cards)]
    decks = {'1': make_deck('Default', 1, now), str(PARENT_DECK[1]): make_deck(*PARENT_DECK, now)}
    models, counts = {}, {}
    for code in used:
        language = LANGUAGES[code]
        decks[str(language['deck'])] = make_deck(f'{PARENT_DECK[0]}::{language["name"]}', language['deck'], now)
        models[str(language['model'])] = make_model(language, now)
    conf = {**CONF, 'nextPos': len(cards) + 1, 'curModel': str(LANGUAGES[used[0]]['model'])}

    folder = tempfile.mkdtemp()
    path = os.path.join(folder, 'collection.anki2')
    try:
        db = sqlite3.connect(path)
        db.executescript(SCHEMA)
        db.execute('INSERT INTO col VALUES (1,?,?,?,11,0,0,0,?,?,?,?,?)',
                   (now, stamp, stamp, *(json.dumps(x) for x in (conf, models, decks, DECK_OPTIONS, {}))))
        for i, card in enumerate(cards):
            language, fields = LANGUAGES[card['language']], build_fields(card, reverse)
            tags = ' '.join(re.sub(r'\s+', '-', t.strip()) for t in [*card.get('tags', []), *([tag] if tag else [])] if t.strip())
            plain = html.unescape(re.sub(r'<[^>]+>', '', fields[0]))
            note = stamp + i
            db.execute('INSERT INTO notes VALUES (?,?,?,?,-1,?,?,?,?,0,?)', (
                note, identity(card), language['model'], now, f' {tags} ' if tags else '', '\x1f'.join(fields), plain,
                int(hashlib.sha1(plain.encode()).hexdigest()[:8], 16), ''))
            for order in range(2 if reverse else 1):
                db.execute('INSERT INTO cards VALUES (?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,?)', (stamp + i * 2 + order, note, language['deck'], order, now, i + 1, ''))
            counts[language['name']] = counts.get(language['name'], 0) + 1
        db.commit()
        db.close()
        with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as package:
            package.write(path, 'collection.anki2')
            media = {media_name(card, card[kind]): card[kind] for card in cards for kind in ('audio', 'picture') if card.get(kind)}
            for i, file in enumerate(media.values()):
                package.write(file, str(i))
            package.writestr('media', json.dumps({str(i): name for i, name in enumerate(media)}))
    finally:
        if os.path.exists(path):
            os.remove(path)
        os.rmdir(folder)
    return counts


def main():
    parser = argparse.ArgumentParser(description='Turn a JSON list of vocabulary cards into an Anki file (.apkg).')
    parser.add_argument('cards', help='the JSON file with the cards')
    parser.add_argument('output', help='the Anki file to write, for example my-words.apkg')
    parser.add_argument('--reverse', action='store_true', help='also make a second card for each word: meaning on the front, word on the back')
    parser.add_argument('--tag', help='a tag for every card, for example "chapter 3"')
    options = parser.parse_args()
    try:
        with open(options.cards, encoding='utf-8') as file:
            counts = build(json.load(file), options.output, options.reverse, options.tag)
    except json.JSONDecodeError as error:
        sys.exit(f'{options.cards} is not valid JSON: {error}')
    except (CardError, OSError) as error:
        sys.exit(str(error))
    print(f'{options.output}: ' + ', '.join(f'{number} {name} word{"s" if number > 1 else ""}' for name, number in counts.items()))


if __name__ == '__main__':
    main()
