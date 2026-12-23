import numpy as np

from quality import recordings as r


def test_a_conversation_knows_where_each_phrase_is_and_quiets_every_second():
    phrases = [{"text": "раз два"}, {"text": "три четыре"}]
    x, turns = r.conversation(phrases, [np.ones(16000, dtype=np.float32) * 0.1] * 2, -30.0, 1)
    assert [t["quiet"] for t in turns] == [False, True]
    a, b = (np.sqrt(np.mean(x[int(t["start"] * 16000):int(t["end"] * 16000)] ** 2)) for t in turns)
    assert 25 < 20 * np.log10(a / b) < 31


def test_a_phrase_not_written_is_lost_and_an_open_end_is_counted():
    turns = [{"start": 0, "end": 2, "text": "привет как дела", "quiet": False}, {"start": 5, "end": 7, "text": "всё хорошо спасибо", "quiet": True}]
    words = [{"start": 0.1, "end": 0.5, "word": " Привет,"}, {"start": 0.6, "end": 0.9, "word": " как"}, {"start": 1.0, "end": 1.5, "word": " дела?"}]
    first, second = r.phrase_results(turns, [{"words": words}], "ru")
    assert not first["lost"] and not first["open"] and first["errors"] == 0
    assert second["lost"] and second["open"] and second["errors"] == 3
