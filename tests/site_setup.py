"""Write docs/note-types.json from the skill's script, so the website makes the same cards. Used by package.sh."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'anki-flashcards/scripts'))
import make_deck as skill  # noqa: E402


def setup():
    return {
        'schema': skill.SCHEMA, 'options': skill.DECK_OPTIONS, 'conf': skill.CONF,
        'decks': [skill.make_deck('Default', 1, 0), skill.make_deck(*skill.PARENT_DECK, 0)],
        'languages': {code: {
            'url': language['url'], 'dictionary': language['dictionary'], 'model': skill.make_model(language, 0),
            'deck': skill.make_deck(f'{skill.PARENT_DECK[0]}::{language["name"]}', language['deck'], 0),
        } for code, language in skill.LANGUAGES.items()},
    }


if __name__ == '__main__':
    (ROOT / 'docs/note-types.json').write_text(json.dumps(setup(), ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
