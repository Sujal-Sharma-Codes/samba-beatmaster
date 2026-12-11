import pytest

from analytics import player
from game.core import build_chart
from game.simulate import simulate_session


def test_simulated_player_stats_recover_bias(synthetic_result):
    chart = build_chart(synthetic_result, "normal")
    s = simulate_session(chart, skill_sd_ms=25, bias_ms=40, miss_prob=0.0,
                         stray_prob=0.0, seed=3)
    stats = player.summarize(s.log_dataframe())
    assert stats["hit_rate"] > 0.95
    assert stats["mean_error_ms"] == pytest.approx(40, abs=12)
    assert stats["suggested_latency_adjust_ms"] == pytest.approx(40, abs=12)


def test_save_and_load_flags_simulated(synthetic_result, tmp_path):
    chart = build_chart(synthetic_result, "normal")
    s = simulate_session(chart, seed=1, song="x", difficulty="normal")
    player.save_session(s, str(tmp_path), prefix="simulated_t")
    player.save_session(s, str(tmp_path), prefix="session_t")
    df = player.load_sessions(str(tmp_path))
    flags = df.groupby("session_id")["is_simulated"].first().to_dict()
    assert sorted(flags.values()) == [False, True]
    assert len(player.by_session(df)) == 2
    assert not player.by_lane(df).empty


def test_load_sessions_empty_dir(tmp_path):
    assert player.load_sessions(str(tmp_path)).empty
