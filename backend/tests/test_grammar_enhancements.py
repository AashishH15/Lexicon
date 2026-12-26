"""Tests for context-based English grammar enhancements."""

import sys
import time
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from grammar_rule_benchmark import _load_cases, _score_case  # noqa: E402

import grammar_enhancements  # noqa: E402
from grammar_enhancements import enhance_matches  # noqa: E402


def _corrections(text, matches):
    return [
        (
            text.encode("utf-16-le")[
                match["offset"] * 2 : (match["offset"] + match["length"]) * 2
            ].decode("utf-16-le"),
            match["replacements"][0],
        )
        for match in matches
    ]


def test_homophone_sentence_returns_three_corrections():
    text = "Their going to there house over they're."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [
        ("Their", "They're"),
        ("there", "their"),
        ("they're", "there"),
    ]


def test_to_too_two_sentence_returns_three_corrections():
    text = "I went too the store to buy to apples, and it was two expensive."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [
        ("too", "to"),
        ("to", "two"),
        ("two", "too"),
    ]


def test_agreement_and_past_tense_sentence_returns_two_corrections():
    text = "She receive the document yesterday and are very happy."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [
        ("receive", "received"),
        ("are", "was"),
    ]


def test_collective_subject_uses_singular_verb():
    text = "The team have finished, and is going home."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("have", "has")]


def test_collective_subject_keeps_uk_plural_agreement():
    text = "The team have finished, and is going home."

    assert enhance_matches(text, [], "en-GB") == []


def test_possessive_confusion_is_detected():
    text = "I know your going."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("your", "you're")]


def test_additional_confusion_pairs_are_detected():
    text = "They're car is parked over their by they're."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [
        ("They're", "Their"),
        ("their", "there"),
        ("they're", "there"),
    ]


def test_existing_match_is_replaced_when_context_rule_is_more_specific():
    text = "They are over they're."
    base_match = {
        "offset": text.rfind("they're"),
        "length": len("they're"),
        "message": "Contraction at sentence end",
        "replacements": ["they are"],
        "rule": {"id": "CONTRACTION_ENDS"},
    }

    matches = enhance_matches(text, [base_match])

    assert _corrections(text, matches) == [("they're", "there")]


def test_non_english_text_is_unchanged():
    text = "Their going to there house."
    base_match = {
        "offset": 0,
        "length": 5,
        "message": "Existing match",
        "replacements": ["Their"],
        "rule": {"id": "TEST"},
    }

    assert enhance_matches(text, [base_match], "fr-FR") == [base_match]


def test_check_text_applies_enhancements_after_language_tool(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])
    text = "I know your going."

    matches = languagetool.check_text(text)

    assert _corrections(text, matches) == [("your", "you're")]


@pytest.mark.parametrize(
    "text",
    [
        "Their house is over there.",
        "You're going to love your new desk.",
        "It was two expensive cars.",
    ],
)
def test_valid_context_is_not_flagged(text):
    assert enhance_matches(text, []) == []


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "Please advice me before the meeting.",
            ("advice", "advise"),
        ),
        (
            "She gave me good advise.",
            ("advise", "advice"),
        ),
        (
            "Remember to breath slowly.",
            ("breath", "breathe"),
        ),
        (
            "Take a deep breathe.",
            ("breathe", "breath"),
        ),
        (
            "The school principle addressed the students.",
            ("principle", "principal"),
        ),
        (
            "The guiding principal is fairness.",
            ("principal", "principle"),
        ),
        (
            "She has past the exam.",
            ("past", "passed"),
        ),
        (
            "We walked passed the store.",
            ("passed", "past"),
        ),
        (
            "She lead the team yesterday.",
            ("lead", "led"),
        ),
        (
            "It had a strong affect on sales.",
            ("affect", "effect"),
        ),
        (
            "The policy will effect everyone.",
            ("effect", "affect"),
        ),
    ],
)
def test_high_confidence_confusion_pairs_are_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "I don't want to loose my keys.",
            ("loose", "lose"),
        ),
        (
            "The shirt has a lose fit.",
            ("lose", "loose"),
        ),
        (
            "Please except my apology.",
            ("except", "accept"),
        ),
        (
            "Everyone accept John was invited.",
            ("accept", "except"),
        ),
        (
            "She gave me a nice complement.",
            ("complement", "compliment"),
        ),
        (
            "The red shoes compliment her outfit.",
            ("compliment", "complement"),
        ),
    ],
)
def test_additional_high_confidence_confusion_pairs_are_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "She ate a apple.",
            ("a", "an"),
        ),
        (
            "He is an university student.",
            ("an", "a"),
        ),
    ],
)
def test_a_an_confusion_is_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "She works a 8-hour day twice a week.",
            ("a", "an"),
        ),
        (
            "It was an 110-page report.",
            ("an", "a"),
        ),
    ],
)
def test_a_an_confusion_before_numbers_is_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text",
    [
        "She works an 8-hour day twice a week.",
        "It was a 110-page report.",
    ],
)
def test_a_an_before_numbers_does_not_flag_valid_contexts(text):
    assert enhance_matches(text, []) == []


@pytest.mark.parametrize(
    "text",
    [
        "I don't want to lose my keys.",
        "The shirt has a loose fit.",
        "Please accept my apology.",
        "Everyone except John was invited.",
        "She gave me a nice compliment.",
        "The red shoes complement her outfit.",
        "She ate an apple.",
        "He is a university student.",
        "She waited for an hour.",
        "He made a useful suggestion.",
    ],
)
def test_new_confusion_rules_do_not_flag_valid_contexts(text):
    assert enhance_matches(text, []) == []


def test_a_an_offsets_use_utf16_units():
    text = "😀 She ate a apple."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("a", "an")]
    assert matches[0]["offset"] == 11
    assert matches[0]["length"] == 1


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "I don't have no money.",
            ("no", "any"),
        ),
        (
            "She doesn't know nothing.",
            ("nothing", "anything"),
        ),
        (
            "We didn't go nowhere.",
            ("nowhere", "anywhere"),
        ),
        (
            "He can't find nobody.",
            ("nobody", "anybody"),
        ),
        (
            "I do not have no reason to worry.",
            ("no", "any"),
        ),
        (
            "They never said nothing.",
            ("nothing", "anything"),
        ),
    ],
)
def test_double_negatives_are_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text",
    [
        "I don't have any money.",
        "She doesn't know anything.",
        "We didn't go anywhere.",
        "He can't find anybody.",
        "I have no reason to worry.",
        "Nobody called.",
        "The result is not impossible.",
        "The change is not uncommon.",
        "I don't know. Nobody called.",
        "I don't know, nobody called.",
        "I don't know whether nobody called.",
        "I don't know if nothing changed.",
        "I don't think it's no longer relevant.",
    ],
)
def test_valid_negative_contexts_are_not_flagged(text):
    assert enhance_matches(text, []) == []


def test_double_negative_offsets_use_utf16_units():
    text = "😀 I don't have no money."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("no", "any")]
    assert matches[0]["offset"] == 16
    assert matches[0]["length"] == 2


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "Hello , world.",
            (" ,", ","),
        ),
        (
            "What ?",
            (" ?", "?"),
        ),
        (
            "Wait ; continue.",
            (" ;", ";"),
        ),
        (
            "See ( this",
            ("( ", "("),
        ),
        (
            "See [ item",
            ("[ ", "["),
        ),
        (
            "See item )",
            (" )", ")"),
        ),
        (
            "What??",
            ("??", "?"),
        ),
        (
            "Stop!!",
            ("!!", "!"),
        ),
    ],
)
def test_punctuation_spacing_and_repetition_are_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "However we left.",
            ("However", "However,"),
        ),
        (
            "It was late. Therefore we left.",
            ("Therefore", "Therefore,"),
        ),
        (
            "For example this works.",
            ("For example", "For example,"),
        ),
        (
            "I went home, it was late.",
            (",", ";"),
        ),
        (
            "The meeting ended, everyone left.",
            (",", ";"),
        ),
    ],
)
def test_sentence_level_punctuation_is_detected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text",
    [
        "Hello, world.",
        "What?",
        "Wait; continue.",
        "See (this).",
        "See [item].",
        "What?!",
        "Wait...",
        "However, we left.",
        "For example, this works.",
        "It was late. Therefore, we left.",
        "I went home, and it was late.",
        "When I arrived, it was late.",
        "Although it rained, we left.",
        "He said however we left.",
    ],
)
def test_valid_punctuation_contexts_are_not_flagged(text):
    assert enhance_matches(text, []) == []


def test_punctuation_matches_use_punctuation_metadata():
    matches = enhance_matches("Hello , world.", [])

    assert matches[0]["rule"]["id"] == "LEXICON_PUNCTUATION"
    assert matches[0]["rule"]["description"] == "Lexicon punctuation rule"


def test_punctuation_match_replaces_an_overlapping_engine_match():
    text = "Hello , world."
    base_match = {
        "offset": 6,
        "length": 1,
        "message": "Existing comma match",
        "replacements": [","],
        "rule": {"id": "PUNCT_BASE"},
    }

    matches = enhance_matches(text, [base_match])

    assert _corrections(text, matches) == [(" ,", ",")]
    assert matches[0]["rule"]["id"] == "LEXICON_PUNCTUATION"


@pytest.mark.parametrize("language", ["en-US", "en-GB"])
def test_punctuation_rules_run_for_selected_english_locales(language):
    matches = enhance_matches("Hello , world.", [], language)

    assert _corrections("Hello , world.", matches) == [(" ,", ",")]


def test_punctuation_rules_do_not_run_for_non_english_text():
    text = "Hello , world."
    base_match = {
        "offset": 0,
        "length": 5,
        "message": "Existing match",
        "replacements": ["Hello"],
        "rule": {"id": "TEST"},
    }

    assert enhance_matches(text, [base_match], "fr-FR") == [base_match]


def test_punctuation_offsets_use_utf16_units():
    text = "😀 Hello , world."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [(" ,", ",")]
    assert matches[0]["offset"] == 8
    assert matches[0]["length"] == 2


def test_punctuation_rule_is_filtered_by_user_dictionary(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])

    assert languagetool.check_text(
        "Hello , world.",
        ignore=[","],
    ) == []


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "The dogs in the yard barks loudly.",
            ("barks", "bark"),
        ),
        (
            "The report from the managers are incomplete.",
            ("are", "is"),
        ),
    ],
)
def test_subject_verb_agreement_survives_intervening_prepositional_phrases(
    text, expected
):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "The proposal from the engineers are incomplete.",
            ("are", "is"),
        ),
        (
            "The engineers in the laboratory works efficiently.",
            ("works", "work"),
        ),
        (
            "The results of the latest experiment shows a problem.",
            ("shows", "show"),
        ),
        (
            "The result of the latest experiments show a problem.",
            ("show", "shows"),
        ),
        (
            "The children in the courtyard is noisy.",
            ("is", "are"),
        ),
        (
            "The device from the labs have errors.",
            ("have", "has"),
        ),
        (
            "The researcher in the labs do careful work.",
            ("do", "does"),
        ),
        (
            "The senior researchers in the laboratory works efficiently.",
            ("works", "work"),
        ),
        (
            "The analysis of the samples are complete.",
            ("are", "is"),
        ),
        (
            "The analyses of the samples is complete.",
            ("is", "are"),
        ),
        (
            "Many researchers in the laboratory works efficiently.",
            ("works", "work"),
        ),
        (
            "Each researcher in the laboratory work efficiently.",
            ("work", "works"),
        ),
    ],
)
def test_general_pos_lite_agreement_handles_unlisted_subjects(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text, expected",
    [
        (
            "Dogs in the yard barks loudly.",
            ("barks", "bark"),
        ),
        (
            "Students near the gym eats lunch.",
            ("eats", "eat"),
        ),
        (
            "Files on the server needs review.",
            ("needs", "need"),
        ),
        (
            "Children in the park is noisy.",
            ("is", "are"),
        ),
        (
            "People in the lobby has questions.",
            ("has", "have"),
        ),
        (
            "Managers in the office has concerns.",
            ("has", "have"),
        ),
    ],
)
def test_bare_plural_subjects_use_plural_verbs(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == [expected]


@pytest.mark.parametrize(
    "text",
    [
        "Dogs in the yard bark loudly.",
        "Reports from the team arrive daily.",
        "People in the lobby wait patiently.",
        "News from the station is surprising.",
        "Williams in the office works late.",
        "The dogs in the yard bark loudly.",
    ],
)
def test_bare_plural_agreement_does_not_flag_valid_contexts(text):
    assert enhance_matches(text, []) == []


@pytest.mark.parametrize(
    "text",
    [
        "The proposal from the engineers is incomplete.",
        "The engineers in the laboratory work efficiently.",
        "The results of the latest experiment show a problem.",
        "The result of the latest experiments shows a problem.",
        "The analysis of the samples is complete.",
        "The news from the station is surprising.",
        "The engineers work efficiently.",
        "They reviewed the proposal from the engineers.",
        "The reports from the team that works are complete.",
        "The series of tests is complete.",
        "The researchers in the lab\nworks efficiently.",
    ],
)
def test_general_pos_lite_agreement_does_not_flag_valid_contexts(text):
    assert enhance_matches(text, []) == []


def test_general_pos_lite_agreement_preserves_utf16_offsets():
    text = "😀 The researchers in the laboratory works efficiently."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("works", "work")]
    expected_offset = len(
        "😀 The researchers in the laboratory ".encode("utf-16-le")
    ) // 2
    assert matches[0]["offset"] == expected_offset
    assert matches[0]["length"] == len("works")


@pytest.mark.parametrize(
    "text",
    [
        "Please advise me before the meeting.",
        "She gave me good advice.",
        "Remember to breathe slowly.",
        "Take a deep breath.",
        "The school principal addressed the students.",
        "The guiding principle is fairness.",
        "She has passed the exam.",
        "We walked past the store.",
        "She led the team yesterday.",
        "It had a strong effect on sales.",
        "The policy will affect everyone.",
        "The dogs in the yard bark loudly.",
        "The report from the managers is incomplete.",
        "The news from the station is surprising.",
        "The dogs in the yard\nbarks loudly.",
    ],
)
def test_high_confidence_rules_do_not_flag_valid_contexts(text):
    assert enhance_matches(text, []) == []


def test_custom_rule_offsets_use_utf16_units():
    text = "😀 Please advice me."
    matches = enhance_matches(text, [])

    assert _corrections(text, matches) == [("advice", "advise")]
    assert matches[0]["offset"] == 10
    assert matches[0]["length"] == len("advice")
    encoded = text.encode("utf-16-le")
    start = matches[0]["offset"] * 2
    end = start + matches[0]["length"] * 2
    assert encoded[start:end].decode("utf-16-le") == "advice"


def _utf16_offset(text, python_index):
    return len(text[:python_index].encode("utf-16-le")) // 2


def test_filter_ignored_keeps_match_when_ignore_matches_python_slice_only():
    import languagetool

    text = "😀 bad"
    match = {
        "offset": 3,
        "length": 3,
        "message": "Ignored",
        "replacements": [],
        "rule": {"id": "RULE", "description": ""},
    }

    assert languagetool._filter_ignored([match], text, ["ad"]) == [match]


def test_filter_ignored_removes_ignored_word_after_emoji():
    import languagetool

    text = "😀 bad"
    match = {
        "offset": 3,
        "length": 3,
        "message": "Ignored",
        "replacements": [],
        "rule": {"id": "RULE", "description": ""},
    }

    assert languagetool._filter_ignored([match], text, ["bad"]) == []


def test_check_text_keeps_match_when_ignore_matches_python_slice_only(
    monkeypatch,
):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])
    text = "😀 Please advice me."

    matches = languagetool.check_text(text, ignore=["dvice"])

    assert _corrections(text, matches) == [("advice", "advise")]


def test_check_text_filters_ignored_word_after_emoji(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])
    text = "😀 Please advice me."

    assert languagetool.check_text(text, ignore=["advice"]) == []


def test_overlapping_engine_match_uses_utf16_offsets():
    text = "😀 They are over they're."
    python_start = text.rfind("they're")
    base_match = {
        "offset": _utf16_offset(text, python_start),
        "length": len("they're"),
        "message": "Contraction at sentence end",
        "replacements": ["they are"],
        "rule": {"id": "CONTRACTION_ENDS"},
    }

    matches = enhance_matches(text, [base_match])

    assert _corrections(text, matches) == [("they're", "there")]


def test_combined_pipeline_match_decodes_with_utf16_slice(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)

    def _fake_local(_text, _language="en-US"):
        return [
            {
                "offset": 3,
                "length": 3,
                "message": "Spelling",
                "replacements": ["bad"],
                "rule": {"id": "SPELL", "description": ""},
            }
        ]

    monkeypatch.setattr(languagetool, "_check_local", _fake_local)
    text = "😀 bad"

    matches = languagetool.check_text(text)

    assert len(matches) == 1
    encoded = text.encode("utf-16-le")
    start = matches[0]["offset"] * 2
    end = start + matches[0]["length"] * 2
    assert encoded[start:end].decode("utf-16-le") == "bad"


def test_custom_rule_is_filtered_by_user_dictionary(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])

    assert languagetool.check_text(
        "Please advice me.",
        ignore=["advice"],
    ) == []


def test_double_negative_rule_is_filtered_by_user_dictionary(monkeypatch):
    import languagetool

    monkeypatch.setattr(languagetool, "CHECK_URL", None)
    monkeypatch.setattr(languagetool, "_check_local", lambda *_args: [])

    assert languagetool.check_text(
        "I don't have no money.",
        ignore=["no"],
    ) == []


@pytest.mark.parametrize(
    "case",
    _load_cases(),
    ids=lambda case: case["id"],
)
def test_fixed_grammar_rule_corpus_has_no_regressions(case):
    result = _score_case(case)

    assert result["true_positives"] == result["expected"]
    assert result["false_positives"] == 0
    assert result["false_negatives"] == 0
    assert result["offset_errors"] == 0

# --- Phase 1: ESL mass nouns ---


@pytest.mark.parametrize(
    ('text', 'expected'),
    [
        ('She gave me many informations about the course.', [('informations', 'information')]),
        ('Please send your feedbacks after the meeting.', [('feedbacks', 'feedback')]),
        ('The lab bought new equipments last week.', [('equipments', 'equipment')]),
        ('He offered useful advices to the team.', [('advices', 'advice')]),
        ('They stored the furnitures in the warehouse.', [('furnitures', 'furniture')]),
        ('We checked our luggages at the counter.', [('luggages', 'luggage')]),
        ('Students submitted their homeworks on time.', [('homeworks', 'homework')]),
        ('The company updated several softwares.', [('softwares', 'software')]),
        ('The factory installed new machineries.', [('machineries', 'machinery')]),
        ('The report cites several evidences.', [('evidences', 'evidence')]),
        ('Their researches on climate were thorough.', [('researches', 'research')]),
    ],
)
def test_mass_noun_invalid_plurals_are_corrected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == expected


@pytest.mark.parametrize(
    ('text', 'expected'),
    [
        ('She gave me an advice yesterday.', [('an advice', 'advice')]),
        ('They purchased an equipment for the lab.', [('an equipment', 'equipment')]),
        ('He shared a feedback with the class.', [('a feedback', 'feedback')]),
        ('We need an information before we decide.', [('an information', 'information')]),
        ('She bought a furniture for the office.', [('a furniture', 'furniture')]),
        ('Please bring a luggage to the desk.', [('a luggage', 'luggage')]),
        ('He completed a homework before dinner.', [('a homework', 'homework')]),
        ('They installed a software on the laptop.', [('a software', 'software')]),
        ('The plant uses a machinery for cutting.', [('a machinery', 'machinery')]),
        ('She presented a research at the conference.', [('a research', 'research')]),
        ('The jury heard an evidence today.', [('an evidence', 'evidence')]),
    ],
)
def test_mass_noun_indefinite_articles_are_corrected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == expected


def test_mass_noun_rules_do_not_fire_on_valid_usage():
    text = (
        'She gave me advice and some feedback about the equipment. '
        'Their research and evidence support the software plan.'
    )
    assert enhance_matches(text, []) == []


def test_mass_noun_rules_do_not_flag_verb_researches():
    text = 'She researches climate patterns every summer.'
    assert enhance_matches(text, []) == []


# --- Phase 1: Stative progressive ---


@pytest.mark.parametrize(
    ('text', 'expected'),
    [
        ('I am knowing the answer now.', [('am knowing', 'know')]),
        ('He is knowing the answer.', [('is knowing', 'knows')]),
        ('They are owning two houses.', [('are owning', 'own')]),
        ('This is resembling the old design.', [('is resembling', 'resembles')]),
        ('The kit is consisting of three parts.', [('is consisting', 'consists')]),
        ('She is understanding the lesson.', [('is understanding', 'understands')]),
        ('We are believing the story.', [('are believing', 'believe')]),
        ('The book is belonging to Sara.', [('is belonging', 'belongs')]),
        ('He is preferring tea to coffee.', [('is preferring', 'prefers')]),
        ('I was knowing the truth then.', [('was knowing', 'knew')]),
        ('They were owning the land.', [('were owning', 'owned')]),
    ],
)
def test_stative_progressive_is_corrected(text, expected):
    assert _corrections(text, enhance_matches(text, [])) == expected


@pytest.mark.parametrize(
    'text',
    [
        'I am having lunch with friends.',
        'We are thinking about the offer.',
        'He is tasting the soup carefully.',
        'The bread is smelling wonderful.',
        'I am feeling better today.',
        'She is looking at the painting.',
    ],
)
def test_stative_progressive_allows_dynamic_polysemes(text):
    assert enhance_matches(text, []) == []


def test_space_before_punctuation_matches_single_and_repeated_spaces():
    text = "Hello , world   !"
    assert _corrections(text, enhance_matches(text, [])) == [
        (" ,", ","),
        ("   !", "!"),
    ]


def test_punctuation_match_is_linear_on_long_whitespace():
    for whitespace in (" ", "\t", " \t"):
        text = whitespace * 25000 + "Clean sentence."
        start = time.monotonic()
        matches = enhance_matches(text, [])
        elapsed = time.monotonic() - start

        assert matches == []
        assert elapsed < 0.25


def test_space_before_punctuation_handles_tabs_boundaries_and_adjacent_marks():
    text = "  , word\n\t ; another \t ) [item ] ,."
    assert _corrections(text, enhance_matches(text, [])) == [
        ("  ,", ","),
        ("\t ;", ";"),
        (" \t )", ")"),
        (" ]", "]"),
        (" ,", ","),
    ]


# One sentence for each group of rules. The text around each error has BMP and
# astral characters, so an offset in code points gives the wrong result.
MIXED_CASES = [
    ("Their going to there house.", [("Their", "They're"), ("there", "their")]),
    ("Café 😀 Please advice me.", [("advice", "advise")]),
    ("I went too the store 🎉🎉.", [("too", "to")]),
    ("日本 Hello , world.", [(" ,", ",")]),
    ("See 😀 ( this.", [("( ", "(")]),
    ("What 👩‍🚀 now??", [("??", "?")]),
    ("However we left 😀.", [("However", "However,")]),
    ("I went home, it was late 𝒳.", [(",", ";")]),
    ("😀 I bought a apple.", [("a", "an")]),
    ("𝒳𝒴 I don't have no money.", [("no", "any")]),
    ("She gave me an advice 😀.", [("an advice", "advice")]),
    ("She gave me many informations.", [("informations", "information")]),
    ("😀 I am knowing the answer.", [("am knowing", "know")]),
    ("The team have finished 😀.", [("have", "has")]),
    ("She receive the file yesterday.", [("receive", "received")]),
    ("The dogs in the yard barks 😀.", [("barks", "bark")]),
    ("The device from the labs have errors.", [("have", "has")]),
    ("Files on the server needs review.", [("needs", "need")]),
]


def test_mixed_text_offsets_stay_exact_for_every_rule_group():
    separator = "\n\n😀𝒳é\n\n"
    text = separator.join(sentence for sentence, _expected in MIXED_CASES)

    matches = enhance_matches(text, [])

    expected = []
    sentence_start = 0
    for sentence, corrections in MIXED_CASES:
        cursor = 0
        for original, replacement in corrections:
            cursor = sentence.index(original, cursor)
            expected.append(
                (
                    _utf16_offset(text, sentence_start + cursor),
                    len(original.encode("utf-16-le")) // 2,
                    replacement,
                )
            )
            cursor += len(original)
        sentence_start += len(sentence) + len(separator)
    assert [
        (match["offset"], match["length"], match["replacements"][0]) for match in matches
    ] == expected


def _engine_match(offset, length):
    return {
        "offset": offset,
        "length": length,
        "message": "Engine match",
        "replacements": [],
        "rule": {"id": "ENGINE", "description": ""},
    }


@pytest.mark.parametrize(
    ("offset", "length", "kept"),
    [
        (0, 8, True),  # Ends where the added match starts.
        (0, 9, False),
        (8, 0, True),  # Empty, at the start of the added match.
        (9, 0, False),  # Empty, inside the added match.
        (10, 0, True),  # Empty, at the end of the added match.
        (9, 1, False),
        (10, 5, True),  # Starts where the added match ends.
        (0, 20, False),
    ],
)
def test_engine_match_is_dropped_only_when_it_overlaps(offset, length, kept):
    # The added match covers UTF-16 units 8 to 10.
    text = "😀 Hello , wonderful world ."
    engine_match = _engine_match(offset, length)

    assert (engine_match in enhance_matches(text, [engine_match])) is kept


def test_text_over_the_limit_keeps_engine_matches_only(monkeypatch):
    text = "Hello , world."
    engine_matches = [_engine_match(6, 1)]

    monkeypatch.setattr(grammar_enhancements, "MAX_ENHANCED_CHARS", len(text) - 1)
    assert enhance_matches(text, engine_matches) == engine_matches

    monkeypatch.setattr(grammar_enhancements, "MAX_ENHANCED_CHARS", len(text))
    assert _corrections(text, enhance_matches(text, engine_matches)) == [(" ,", ",")]


def test_added_match_limit_keeps_the_first_matches_in_the_text(monkeypatch):
    monkeypatch.setattr(grammar_enhancements, "MAX_ADDED_MATCHES", 3)
    # The article rule runs after the punctuation rule but matches first here.
    text = "She ate a apple , pear , plum , fig , and lime ."
    engine_matches = [_engine_match(offset, 1) for offset in range(len(text))]

    matches = enhance_matches(text, engine_matches)

    added = [match for match in matches if match["rule"]["id"] != "ENGINE"]
    assert _corrections(text, added) == [("a", "an"), (" ,", ","), (" ,", ",")]
    covered = sum(match["length"] for match in added)
    assert len(matches) == len(engine_matches) - covered + len(added)


def test_default_limits():
    assert grammar_enhancements.MAX_ENHANCED_CHARS == 500_000
    assert grammar_enhancements.MAX_ADDED_MATCHES == 5_000


@pytest.mark.parametrize("unit", ["word , ", "never ", "😀 word , ", "a apple "])
def test_dense_matches_do_not_take_quadratic_time(unit):
    text = (unit * (200_000 // len(unit) + 1))[:200_000]
    engine_matches = [_engine_match(offset, 4) for offset in range(0, 200_000, 50)]

    start = time.monotonic()
    matches = enhance_matches(text, engine_matches)
    elapsed = time.monotonic() - start

    added = [match for match in matches if match["rule"]["id"] != "ENGINE"]
    assert len(added) == 5_000
    assert elapsed < 5
