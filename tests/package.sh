#!/bin/sh
# Run this after changing anything in anki-flashcards/. It rebuilds the download and the card design used by the website.
cd "$(dirname "$0")/.." && python3 tests/site_setup.py && rm -f anki-flashcards.zip && zip -qrX anki-flashcards.zip anki-flashcards -x '*__pycache__*' -x '*.DS_Store' && echo "anki-flashcards.zip and docs/note-types.json are up to date"
