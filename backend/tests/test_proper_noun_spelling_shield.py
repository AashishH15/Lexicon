"""Tests for proper-noun / NER spelling shields in LanguageTool results."""

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from grammar_enhancements import _slice_utf16_bytes  # noqa: E402
from languagetool import (  # noqa: E402
    _build_utf16_offset_map,
    _filter_ignored,
    filter_proper_noun_spelling_matches,
)


class CountingStr(str):
    def __new__(cls, value):
        instance = super().__new__(cls, value)
        instance.utf16_encodes = 0
        return instance

    def encode(self, encoding="utf-8", errors="strict"):
        if encoding.lower().replace("_", "-") == "utf-16-le":
            self.utf16_encodes += 1
        return super().encode(encoding, errors)


def _utf16_offset(text, char_index):
    return len(str.encode(text[:char_index], "utf-16-le")) // 2


def _spell(offset, length, token, suggestion='x'):
    return {
        'offset': offset,
        'length': length,
        'message': f'Possible spelling mistake found: {token}',
        'replacements': [suggestion],
        'rule': {'id': 'MORFOLOGIK_RULE_EN_US', 'description': 'Possible spelling mistake'},
    }


def test_mid_sentence_titlecase_spelling_is_suppressed():
    text = 'We visited Bramley last autumn.'
    offset = text.index('Bramley')
    matches = [_spell(offset, len('Bramley'), 'Bramley', 'Brambly')]

    assert filter_proper_noun_spelling_matches(text, matches) == []


def test_sentence_initial_titlecase_spelling_is_kept():
    text = 'Bramley is a small village.'
    matches = [_spell(0, len('Bramley'), 'Bramley', 'Brambly')]

    assert filter_proper_noun_spelling_matches(text, matches) == matches


def test_common_titlecase_typo_near_dictionary_word_is_kept():
    text = 'I saw Teh dog run.'
    offset = text.index('Teh')
    matches = [_spell(offset, len('Teh'), 'Teh', 'The')]

    assert filter_proper_noun_spelling_matches(text, matches) == matches


def test_repeated_titlecase_entity_suppresses_later_spelling_flags():
    text = 'Kwai arrived early. Later, Kwai left quietly.'
    first = text.index('Kwai')
    second = text.index('Kwai', first + 1)
    matches = [
        _spell(first, len('Kwai'), 'Kwai', 'Quay'),
        _spell(second, len('Kwai'), 'Kwai', 'Quay'),
    ]

    filtered = filter_proper_noun_spelling_matches(text, matches)

    assert filtered == matches[:1]


def test_non_spelling_rules_are_unchanged():
    text = 'We visited Bramley last autumn.'
    offset = text.index('Bramley')
    matches = [
        {
            'offset': offset,
            'length': len('Bramley'),
            'message': 'Style',
            'replacements': ['the village'],
            'rule': {'id': 'STYLE_HINT', 'description': 'Style'},
        }
    ]

    assert filter_proper_noun_spelling_matches(text, matches) == matches


def test_lowercase_spelling_flags_are_unchanged():
    text = 'I recieved the package.'
    offset = text.index('recieved')
    matches = [_spell(offset, len('recieved'), 'recieved', 'received')]

    assert filter_proper_noun_spelling_matches(text, matches) == matches


def test_filter_proper_noun_spelling_matches_encodes_utf16_once_and_handles_non_bmp_unsorted():
    raw = (
        "😀 First. Bramley arrived. "
        "We saw Bramley again. "
        "Later, Kwai left. "
        "Next. Kwai returned. "
        + "We visited Zephyr. " * 200
    )
    text = CountingStr(raw)
    first_bramley = raw.index("Bramley")
    second_bramley = raw.index("Bramley", first_bramley + 1)
    first_kwai = raw.index("Kwai")
    second_kwai = raw.index("Kwai", first_kwai + 1)

    kept_bramley = _spell(_utf16_offset(raw, first_bramley), len("Bramley"), "Bramley", "Brambly")
    drop_bramley = _spell(_utf16_offset(raw, second_bramley), len("Bramley"), "Bramley", "Brambly")
    drop_kwai = _spell(_utf16_offset(raw, first_kwai), len("Kwai"), "Kwai", "Quay")
    kept_kwai = _spell(_utf16_offset(raw, second_kwai), len("Kwai"), "Kwai", "Quay")

    zephyr_matches = []
    pos = 0
    while True:
        idx = raw.find("Zephyr", pos)
        if idx == -1:
            break
        zephyr_matches.append(_spell(_utf16_offset(raw, idx), len("Zephyr"), "Zephyr", "Zeph"))
        pos = idx + 1

    # Reverse order proves non-sorted match offsets are handled accurately.
    matches = list(reversed([kept_bramley, drop_bramley, drop_kwai, kept_kwai, *zephyr_matches]))

    filtered = filter_proper_noun_spelling_matches(text, matches)

    assert text.utf16_encodes == 1
    assert filtered == [kept_kwai, kept_bramley]


def test_filter_proper_noun_spelling_matches_encodes_utf16_once_on_bmp():
    raw = "We saw Bramley. " * 100
    text = CountingStr(raw)
    matches = []
    pos = 0
    while True:
        idx = raw.find("Bramley", pos)
        if idx == -1:
            break
        matches.append(_spell(idx, len("Bramley"), "Bramley", "Brambly"))
        pos = idx + 1

    filtered = filter_proper_noun_spelling_matches(text, matches)

    assert text.utf16_encodes == 1
    assert filtered == []


def test_filter_ignored_encodes_utf16_once_for_many_matches():
    raw = "😀 bad " * 200
    text = CountingStr(raw)
    matches = []
    pos = 0
    while True:
        idx = raw.find("bad", pos)
        if idx == -1:
            break
        matches.append(_spell(_utf16_offset(raw, idx), len("bad"), "bad", "good"))
        pos = idx + 1

    assert _filter_ignored(matches, text, ["bad"]) == []
    assert text.utf16_encodes == 1


def test_slice_utf16_bytes_edge_cases():
    assert _slice_utf16_bytes(b"", 0, 1) == ""
    assert _slice_utf16_bytes(b"", 0, 0) == ""
    encoded = "😀a".encode("utf-16-le")
    assert _slice_utf16_bytes(encoded, -1, 1) == ""
    assert _slice_utf16_bytes(encoded, 0, 0) == ""
    assert _slice_utf16_bytes(encoded, 0, -2) == ""
    assert _slice_utf16_bytes(encoded, 10, 1) == ""
    assert _slice_utf16_bytes(encoded, 0, 10) == ""
    # Odd/mid-surrogate slice inside the 2-unit emoji returns empty without raising.
    assert _slice_utf16_bytes(encoded, 1, 1) == ""
    assert _slice_utf16_bytes(encoded, 0, 2) == "😀"
    assert _slice_utf16_bytes(encoded, 2, 1) == "a"
    assert _slice_utf16_bytes(encoded, "0", 1) == ""


def test_build_utf16_offset_map_edge_cases():
    assert _build_utf16_offset_map("", b"", []) == {}
    assert _build_utf16_offset_map("", b"", [-2, 0, 5]) == {-2: 0, 0: 0, 5: 0}
    text = "😀a"
    encoded = text.encode("utf-16-le")
    assert _build_utf16_offset_map(text, encoded, [-1, 0, 1, 2, 3, 99]) == {
        -1: 0,
        0: 0,
        1: 1,
        2: 1,
        3: 2,
        99: 2,
    }
