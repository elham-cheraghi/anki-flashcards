"""Run with:  python3 -m unittest discover tests

The last test imports a deck with Anki's own code. It is skipped unless the `anki` package is installed:
uv run --with anki python -m unittest discover tests
"""
import copy
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKILL = ROOT / 'anki-flashcards'
sys.path.insert(0, str(SKILL / 'scripts'))
sys.path.insert(0, str(ROOT / 'tests'))
import make_deck  # noqa: E402
import site_setup  # noqa: E402

EXAMPLES = json.loads((ROOT / 'examples/cards.json').read_text(encoding='utf-8'))


class MakeDeck(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def rows(self, query, cards=EXAMPLES, **options):
        make_deck.build(cards, self.folder / 'deck.apkg', **options)
        zipfile.ZipFile(self.folder / 'deck.apkg').extract('collection.anki2', self.folder)
        db = sqlite3.connect(self.folder / 'collection.anki2')
        try:
            return db.execute(query).fetchall()
        finally:
            db.close()

    def change(self, index, **changes):
        cards = copy.deepcopy(EXAMPLES)
        cards[index].update(changes)
        return cards

    def test_one_card_per_word_or_two_with_reverse(self):
        self.assertEqual(self.rows('SELECT count(*) FROM cards'), [(4,)])
        self.assertEqual(self.rows('SELECT count(*) FROM cards', reverse=True), [(8,)])

    def test_languages_go_to_their_own_decks(self):
        self.assertEqual(len(self.rows('SELECT DISTINCT did FROM cards')), 2)

    def test_same_word_keeps_its_id(self):
        first = self.rows('SELECT guid FROM notes')
        self.assertEqual(first, self.rows('SELECT guid FROM notes', self.change(2, note='changed')))

    def test_text_is_escaped(self):
        (fields,), = self.rows('SELECT flds FROM notes', self.change(0, note='a < b & **bold**')[:1])
        self.assertIn('a &lt; b &amp; <b>bold</b>', fields)

    def test_dictionary_links(self):
        fields = ' '.join(row[0] for row in self.rows('SELECT flds FROM notes'))
        self.assertIn('ldoceonline.com/dictionary/put-off"', fields)
        self.assertIn('wiktionary.org/wiki/Haus#German"', fields)

    def test_mistakes_are_explained(self):
        for cards, message in [
            (self.change(2, article=None), 'der, die or das'),
            (self.change(2, word='das Haus'), 'without its article'),
            (self.change(2, forms=''), 'plural'),
            (self.change(3, meanings=[{'definition': 'x', 'examples': [{'text': 'x', 'english': 'x'}]}]), 'translation'),
            (self.change(0, meanings=[]), 'at least one meaning'),
            (self.change(0, language='xx'), 'language'),
            (EXAMPLES + EXAMPLES[:1], 'already in the list'),
            ([], 'at least one card'),
        ]:
            with self.subTest(message), self.assertRaisesRegex(make_deck.CardError, message):
                make_deck.build(cards, self.folder / 'deck.apkg')

    def test_examples_in_the_instructions_work(self):
        block = re.search(r'```json\n(.*?)```', (SKILL / 'SKILL.md').read_text(encoding='utf-8'), re.S).group(1)
        self.assertEqual(make_deck.build(json.loads(block), self.folder / 'deck.apkg'), {'English': 1, 'German': 1})

    def test_download_matches_the_source(self):
        with zipfile.ZipFile(ROOT / 'anki-flashcards.zip') as package:
            names = {n for n in package.namelist() if not n.endswith('/')}
            files = {str(p.relative_to(ROOT)) for p in SKILL.rglob('*') if p.is_file() and '__pycache__' not in p.parts}
            self.assertEqual(names, files)
            for name in names:
                self.assertEqual(package.read(name), (ROOT / name).read_bytes(), name)

    def with_media(self):
        (self.folder / 'word.mp3').write_bytes(b'ID3 test sound')
        (self.folder / 'word.JPG').write_bytes(b'test picture')
        return self.change(2, audio=str(self.folder / 'word.mp3'), picture=str(self.folder / 'word.JPG'))

    def test_sound_and_picture_are_packed(self):
        fields = self.rows('SELECT flds FROM notes ORDER BY id', self.with_media())[2][0].split('\x1f')
        speak, sound, back, cue = (fields[make_deck.FIELDS.index(name)] for name in ('Speak', 'Pronunciation', 'Meanings', 'Cue'))
        with zipfile.ZipFile(self.folder / 'deck.apkg') as package:
            names = json.loads(package.read('media'))
            self.assertEqual([package.read(number) for number in names], [b'ID3 test sound', b'test picture'])
        self.assertEqual((speak, sound), ('', f'[sound:{names["0"]}]'))
        self.assertIn(f'<img src="{names["1"]}">', back)
        self.assertIn(f'<img src="{names["1"]}">', cue)

    def test_website_uses_the_same_design(self):
        self.assertEqual(json.loads((ROOT / 'docs/note-types.json').read_text(encoding='utf-8')), json.loads(json.dumps(site_setup.setup())))

    @unittest.skipUnless(shutil.which('node'), 'Node.js is not installed')
    def test_website_makes_the_same_cards(self):
        query = 'SELECT guid, mid, tags, flds, sfld, csum, did, ord, due FROM notes JOIN cards ON nid = notes.id ORDER BY cards.id'
        cards = self.with_media()
        cards[2]['picture'] = str(shutil.copy(cards[2]['picture'], self.folder / 'picture.jpg'))
        expected = self.rows(query, cards, reverse=True)
        (self.folder / 'cards.json').write_text(json.dumps(cards), encoding='utf-8')
        subprocess.run(['node', ROOT / 'tests/build_with_site.mjs', self.folder / 'cards.json', self.folder / 'site.apkg'], check=True)
        with zipfile.ZipFile(self.folder / 'site.apkg') as package, zipfile.ZipFile(self.folder / 'deck.apkg') as skill:
            self.assertIsNone(package.testzip())
            self.assertEqual(json.loads(package.read('media')), json.loads(skill.read('media')))
            package.extract('collection.anki2', self.folder)
        db = sqlite3.connect(self.folder / 'collection.anki2')
        self.addCleanup(db.close)
        self.assertEqual(db.execute(query).fetchall(), expected)

    def test_import_in_anki(self):
        try:
            from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest
        except ImportError:
            self.skipTest('the anki package is not installed')
        col = Collection(str(self.folder / 'test.anki2'))
        self.addCleanup(col.close)

        def load(cards):
            make_deck.build(cards, self.folder / 'deck.apkg', reverse=True)
            options = ImportAnkiPackageOptions(merge_notetypes=True, with_scheduling=False)
            col.import_anki_package(ImportAnkiPackageRequest(package_path=str(self.folder / 'deck.apkg'), options=options))

        load(EXAMPLES)
        self.assertEqual((col.note_count(), col.card_count()), (4, 8))
        self.assertEqual({d.name for d in col.decks.all_names_and_ids() if '::' in d.name}, {'Vocabulary::English', 'Vocabulary::German'})
        for card_id in col.find_cards(''):
            output = col.get_card(card_id).render_output()
            self.assertNotIn('{{', output.question_text + output.answer_text)
            self.assertTrue(output.answer_av_tags or output.question_av_tags, 'the word should be read aloud')
        self.assertEqual(col.fix_integrity()[1], True)
        load(EXAMPLES)
        self.assertEqual(col.note_count(), 4, 'importing twice must not copy cards')

        # Somebody already learned a word, and now gets it again with a sound and a picture.
        card = col.get_card(col.find_cards('Haus card:1')[0])
        card.type, card.queue, card.ivl = 2, 2, 12
        col.update_card(card)
        time.sleep(1.1)  # Anki compares times in seconds
        load(self.with_media())
        card = col.get_card(card.id)
        output = card.render_output()
        self.assertEqual((col.note_count(), card.ivl), (4, 12), 'the learning progress must stay')
        self.assertIn('<img src=', output.answer_text)
        self.assertEqual([tag.filename for tag in output.question_av_tags], [name for name in os.listdir(col.media.dir()) if name.endswith('.mp3')])


if __name__ == '__main__':
    unittest.main()
