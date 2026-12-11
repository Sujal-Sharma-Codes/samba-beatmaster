"""
Integration tests for analysis/pipeline.py — contract structure and
graceful failure handling. No assertions about "correct" musical values,
per project rules.
"""

import json
import pytest

from analysis.pipeline import analyze_song, AnalysisError


REQUIRED_TOP_LEVEL_KEYS = {
    "contract_version", "song", "tempo", "beats", "onsets",
    "features", "timeline", "metadata",
}


def test_contract_has_required_top_level_keys(click_track_wav_file):
    result = analyze_song(click_track_wav_file, song_name="test_song")
    assert REQUIRED_TOP_LEVEL_KEYS.issubset(result.keys())


def test_contract_is_json_serializable(click_track_wav_file):
    result = analyze_song(click_track_wav_file, song_name="test_song")
    # Will raise TypeError if any numpy scalars/arrays leaked through
    # instead of being cast to plain Python types.
    json.dumps(result)


def test_tempo_block_shape(click_track_wav_file):
    result = analyze_song(click_track_wav_file, song_name="test_song")
    tempo = result["tempo"]
    assert set(tempo.keys()) == {"bpm", "confidence", "reliable", "method", "pulse_strength"}
    assert isinstance(tempo["reliable"], bool)
    if tempo["reliable"]:
        assert isinstance(tempo["bpm"], float)
        assert isinstance(tempo["confidence"], float)
    else:
        assert tempo["bpm"] is None
        assert tempo["confidence"] is None


def test_beats_and_onsets_are_lists_of_floats(click_track_wav_file):
    result = analyze_song(click_track_wav_file, song_name="test_song")
    assert isinstance(result["beats"], list)
    assert all(isinstance(t, float) for t in result["beats"])
    assert isinstance(result["onsets"]["times"], list)
    assert all(isinstance(t, float) for t in result["onsets"]["times"])


def test_timeline_length_matches_metadata(click_track_wav_file):
    result = analyze_song(click_track_wav_file, song_name="test_song")
    assert len(result["timeline"]) == result["metadata"]["n_frames"]


def test_nonexistent_file_raises_analysis_error_not_raw_exception():
    with pytest.raises(AnalysisError):
        analyze_song("/nonexistent/path/does_not_exist.mp3")


def test_analysis_error_reports_which_stage_failed():
    try:
        analyze_song("/nonexistent/path/does_not_exist.mp3")
        assert False, "expected AnalysisError"
    except AnalysisError as e:
        assert e.stage  # non-empty
        assert "does_not_exist.mp3" in e.path
