#!/bin/sh
# Rebuild the download (anki-flashcards.zip) after changing anything in anki-flashcards/.
cd "$(dirname "$0")/.." && rm -f anki-flashcards.zip && zip -qrX anki-flashcards.zip anki-flashcards -x '*__pycache__*' -x '*.DS_Store' && echo "anki-flashcards.zip is up to date"
