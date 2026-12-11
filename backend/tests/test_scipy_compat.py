import numpy as np

from analysis.scipy_compat import _pure_python_pava


def test_pure_python_pava_merges_adjacent_violations_and_preserves_weights():
    x = np.array([3.0, 2.0, 4.0, 1.0], dtype=np.float64)
    weights = np.array([1.0, 1.0, 2.0, 1.0], dtype=np.float64)
    bounds = np.full(5, -1, dtype=np.intp)

    x, weights, bounds, count = _pure_python_pava(x, weights, bounds)

    np.testing.assert_allclose(x, [2.5, 2.5, 3.0, 3.0])
    np.testing.assert_allclose(weights[:count], [2.0, 3.0])
    np.testing.assert_array_equal(bounds[:count + 1], [0, 2, 4])
    assert count == 2


def test_pure_python_pava_leaves_monotonic_input_as_singleton_blocks():
    x = np.array([1.0, 2.0, 3.0], dtype=np.float64)
    weights = np.ones(3, dtype=np.float64)
    bounds = np.full(4, -1, dtype=np.intp)

    x, weights, bounds, count = _pure_python_pava(x, weights, bounds)

    np.testing.assert_allclose(x, [1.0, 2.0, 3.0])
    np.testing.assert_allclose(weights[:count], [1.0, 1.0, 1.0])
    np.testing.assert_array_equal(bounds[:count + 1], [0, 1, 2, 3])
    assert count == 3


def test_windows_scipy_compat_installs_the_fallback_before_scipy_loads(monkeypatch):
    import sys
    import analysis.scipy_compat as compat

    module_name = "scipy.optimize._pava_pybind"
    original_module = sys.modules.pop(module_name, None)
    monkeypatch.setattr(compat.sys, "platform", "win32")
    monkeypatch.setattr(compat.metadata, "version", lambda package: "1.18.1")
    try:
        assert compat.install_windows_pava_fallback() is True
        fallback = sys.modules[module_name]
        assert getattr(fallback, "__samba_pure_python_fallback__", False)
        assert fallback.pava is compat._pure_python_pava
    finally:
        sys.modules.pop(module_name, None)
        if original_module is not None:
            sys.modules[module_name] = original_module


def test_pure_sosfilt_matches_scipy_including_state():
    from scipy import signal
    from scipy.signal._sosfilt import _sosfilt
    rng = np.random.default_rng(0)
    sos = signal.butter(6, 0.2, output="sos")
    x = np.ascontiguousarray(rng.standard_normal((3, 500)))
    zi = np.ascontiguousarray(rng.standard_normal((3, sos.shape[0], 2)))
    x1, zi1, x2, zi2 = x.copy(), zi.copy(), x.copy(), zi.copy()
    _sosfilt(sos, x1, zi1)
    from analysis.scipy_compat import _pure_sosfilt
    _pure_sosfilt(sos, x2, zi2)
    np.testing.assert_allclose(x2, x1, rtol=1e-10, atol=1e-12)
    np.testing.assert_allclose(zi2, zi1, rtol=1e-10, atol=1e-12)


def test_blocked_extension_is_replaced_and_import_retried(monkeypatch):
    import sys
    import analysis.scipy_compat as compat
    monkeypatch.setattr(compat.sys, "platform", "win32")
    calls = []

    def probe():
        calls.append(1)
        if len(calls) == 1:
            raise ImportError("DLL load failed while importing _sosfilt: An Application Control policy has blocked this file.",
                              name="scipy.signal._sosfilt")
        if len(calls) == 2:
            raise ImportError("DLL load failed while importing _spline: An Application Control policy has blocked this file.",
                              name="scipy.signal._spline")
    saved = {k: sys.modules.get(k) for k in ("scipy.signal._sosfilt", "scipy.signal._spline")}
    try:
        assert compat.install_blocked_extension_fallbacks(probe) == ["scipy.signal._sosfilt", "scipy.signal._spline"]
        assert sys.modules["scipy.signal._sosfilt"]._sosfilt is compat._pure_sosfilt
        try:
            sys.modules["scipy.signal._spline"].symiirorder1(1, 2, 3)
            raise AssertionError("a stand-in routine must raise when called")
        except RuntimeError as e:
            assert "Application Control" in str(e)
    finally:
        for k, v in saved.items():
            sys.modules.pop(k, None)
            if v is not None:
                sys.modules[k] = v


def test_unrelated_import_errors_are_not_swallowed(monkeypatch):
    import analysis.scipy_compat as compat
    monkeypatch.setattr(compat.sys, "platform", "win32")

    def probe():
        raise ImportError("No module named 'librosa'", name="librosa")
    assert compat.install_blocked_extension_fallbacks(probe) == []


def test_pure_linear_filter_matches_scipy_lfilter():
    from scipy import signal
    from analysis.scipy_compat import _pure_linear_filter
    rng = np.random.default_rng(1)
    x = rng.standard_normal((4, 3, 200))
    b, a = signal.butter(4, 0.3)
    for axis in (-1, 1, 0):
        np.testing.assert_allclose(_pure_linear_filter(b, a, x, axis), signal.lfilter(b, a, x, axis=axis), rtol=1e-9, atol=1e-11)
    fir = np.array([0.2, 0.5, 0.3])
    np.testing.assert_allclose(_pure_linear_filter(fir, [1.0], x[0, 0]), signal.lfilter(fir, [1.0], x[0, 0]), rtol=1e-9, atol=1e-11)
    zi = rng.standard_normal((4, 3, max(len(a), len(b)) - 1))
    y1, z1 = signal.lfilter(b, a, x, axis=-1, zi=zi)
    y2, z2 = _pure_linear_filter(b, a, x, -1, zi)
    np.testing.assert_allclose(y2, y1, rtol=1e-9, atol=1e-11)
    np.testing.assert_allclose(z2, z1, rtol=1e-9, atol=1e-11)


def test_default_probe_forces_lazy_submodules():
    import analysis.scipy_compat as compat
    for must in ("scipy.signal", "librosa.core", "librosa.feature", "librosa.onset", "librosa.beat", "librosa.effects"):
        assert must in compat._PROBE_MODULES
