"""Small compatibility shim for SciPy's Windows PAVA extension.

SciPy 1.12+ imports ``scipy.optimize._pava_pybind`` as part of loading
``scipy.optimize``. On some Windows installations, Application Control
blocks that native ``.pyd`` even though Samba Beatmaster does not use
isotonic regression. Supplying the same small PAVA interface in Python
keeps unrelated audio analysis imports working without weakening Windows
security settings.

The fallback is installed only on Windows with SciPy >= 1.12, before any
module imports librosa/SciPy. Other platforms and older SciPy versions are
left untouched.
"""

from __future__ import annotations

import sys
from importlib import metadata
from types import ModuleType
from typing import Any


def _pure_python_pava(x: Any, weights: Any, block_bounds: Any):
    """SciPy-compatible pool-adjacent-violators implementation.

    Mutates and returns ``x``, ``weights`` and ``block_bounds`` in the same
    shape/format expected by scipy.optimize._isotonic.pava.
    """
    n = len(x)
    # Each stack entry is [start, end, weighted_sum, weight_sum].
    blocks: list[list[float | int]] = []

    for i in range(n):
        weight = float(weights[i])
        blocks.append([i, i + 1, float(x[i]) * weight, weight])

        # Merge adjacent blocks while their means violate monotonic order.
        while len(blocks) >= 2:
            left = blocks[-2]
            right = blocks[-1]
            left_mean = float(left[2]) / float(left[3])
            right_mean = float(right[2]) / float(right[3])
            if left_mean <= right_mean:
                break
            blocks[-2:] = [[
                int(left[0]),
                int(right[1]),
                float(left[2]) + float(right[2]),
                float(left[3]) + float(right[3]),
            ]]

    for j, (start, end, weighted_sum, weight_sum) in enumerate(blocks):
        x[int(start):int(end)] = float(weighted_sum) / float(weight_sum)
        weights[j] = float(weight_sum)
        block_bounds[j] = int(start)

    count = len(blocks)
    block_bounds[count] = n
    return x, weights, block_bounds, count


def install_windows_pava_fallback() -> bool:
    """Preload a pure-Python PAVA module when a recent SciPy is used on Windows."""
    if sys.platform != "win32":
        return False

    try:
        version = metadata.version("scipy")
        parts = version.split(".")
        scipy_major, scipy_minor = int(parts[0]), int(parts[1])
    except (metadata.PackageNotFoundError, ValueError, IndexError):
        return False

    # SciPy 1.12 introduced the PAVA extension and imports it eagerly from
    # scipy.optimize. Older SciPy releases do not need this compatibility path.
    if (scipy_major, scipy_minor) < (1, 12):
        return False

    module_name = "scipy.optimize._pava_pybind"
    if module_name in sys.modules:
        return False

    fallback = ModuleType(module_name)
    fallback.__doc__ = "Pure-Python fallback for SciPy's PAVA extension."
    fallback.pava = _pure_python_pava  # type: ignore[attr-defined]
    fallback.__samba_pure_python_fallback__ = True  # type: ignore[attr-defined]
    sys.modules[module_name] = fallback
    return True


# ---------------------------------------------------------------------------------------------------------------------------
# Blocked compiled modules, in general.
#
# Windows Application Control / Smart App Control decides per FILE which unsigned native extensions may load, so on one laptop
# `scipy.optimize._pava_pybind` is refused, on another `scipy.signal._sosfilt` ("DLL load failed while importing _sosfilt: An
# Application Control policy has blocked this file."). The importing package then fails as a whole, although this app only needs
# a handful of SciPy routines. Strategy: import librosa (which pulls in SciPy); if a SciPy extension is refused, register a
# replacement under that module name and try again. A real replacement exists where the routine is small (sosfilt); for every
# other refused module a stand-in is registered that imports fine and raises a clear error ONLY if a routine from it is called.
# Nothing is changed on non-Windows systems or when nothing is blocked.
# ---------------------------------------------------------------------------------------------------------------------------
import importlib
import re


def _pure_sosfilt(sos: Any, x: Any, zi: Any) -> None:
    """In-place replacement for scipy.signal._sosfilt._sosfilt(sos, x, zi): cascaded biquads, direct form II transposed.

    sos: (n_sections, 6) with a0 == 1; x: (n_signals, n_samples) modified in place; zi: (n_signals, n_sections, 2) modified in place.
    """
    n_signals, n_samples = x.shape
    n_sections = sos.shape[0]
    coeffs = [tuple(sos[s, k].item() for k in range(6)) for s in range(n_sections)]   # plain Python numbers: faster than indexing arrays
    for i in range(n_signals):
        z0 = [zi[i, s, 0].item() for s in range(n_sections)]
        z1 = [zi[i, s, 1].item() for s in range(n_sections)]
        row = x[i]
        out = [None] * n_samples
        for n in range(n_samples):
            cur = row[n].item()
            for s in range(n_sections):
                b0, b1, b2, _a0, a1, a2 = coeffs[s]
                new = b0 * cur + z0[s]
                z0[s] = b1 * cur - a1 * new + z1[s]
                z1[s] = b2 * cur - a2 * new
                cur = new
            out[n] = cur
        x[i, :] = out
        for s in range(n_sections):
            zi[i, s, 0] = z0[s]
            zi[i, s, 1] = z1[s]


def _pure_linear_filter(b: Any, a: Any, x: Any, axis: int = -1, zi: Any = None):
    """Replacement for scipy.signal._sigtools._linear_filter (what scipy.signal.lfilter calls): IIR/FIR filter along `axis`,
    direct form II transposed, vectorised across every other dimension. Returns y, or (y, zf) when zi is given."""
    import numpy as np
    b = np.atleast_1d(b)
    a = np.atleast_1d(a)
    x = np.asarray(x)
    dtype = np.result_type(b, a, x, np.float32) if not np.iscomplexobj(x) else np.result_type(b, a, x)
    n = max(len(a), len(b))
    bb = np.zeros(n, dtype)
    aa = np.zeros(n, dtype)
    bb[:len(b)] = b
    aa[:len(a)] = a
    bb = bb / aa[0]
    aa = aa / aa[0]
    xm = np.moveaxis(x, axis, -1).astype(dtype, copy=False)
    y = np.empty(xm.shape, dtype)
    if zi is None:
        z = np.zeros(xm.shape[:-1] + (n - 1,), dtype)
    else:
        z = np.array(np.moveaxis(np.asarray(zi), axis, -1), dtype=dtype)
    for t in range(xm.shape[-1]):
        xt = xm[..., t]
        yt = bb[0] * xt + (z[..., 0] if n > 1 else 0)
        for k in range(n - 2):
            z[..., k] = z[..., k + 1] + bb[k + 1] * xt - aa[k + 1] * yt
        if n > 1:
            z[..., n - 2] = bb[n - 1] * xt - aa[n - 1] * yt
        y[..., t] = yt
    y = np.moveaxis(y, -1, axis)
    return y if zi is None else (y, np.moveaxis(z, -1, axis))


def _make_stub(module_name: str, real: dict | None = None) -> ModuleType:
    """A module that imports fine. Names in `real` work; any other routine raises a clear error when CALLED, not when imported."""
    mod = ModuleType(module_name)
    mod.__doc__ = f"Fallback for {module_name}, a compiled SciPy file that Windows Application Control refused to load."
    mod.__samba_pure_python_fallback__ = True  # type: ignore[attr-defined]
    for k, v in (real or {}).items():
        setattr(mod, k, v)

    def __getattr__(name: str):
        if name.startswith("__"):
            raise AttributeError(name)

        def _blocked(*_a, **_k):
            raise RuntimeError(f"{module_name}.{name} is unavailable: Windows Application Control blocked that compiled SciPy file "
                               "and no replacement exists for this routine.")
        _blocked.__name__ = name
        return _blocked

    mod.__getattr__ = __getattr__  # type: ignore[attr-defined]
    return mod


_REAL_FALLBACKS = {
    "scipy.signal._sosfilt": {"_sosfilt": _pure_sosfilt},
    "scipy.signal._sigtools": {"_linear_filter": _pure_linear_filter},
    "scipy.optimize._pava_pybind": {"pava": _pure_python_pava},
}


def _blocked_module_name(exc: ImportError) -> str | None:
    """The dotted name of the refused SciPy extension, or None if this ImportError is something else."""
    text = str(exc)
    if "DLL load failed" not in text and "Application Control" not in text and "blocked" not in text.lower():
        return None
    name = getattr(exc, "name", None)
    if isinstance(name, str) and name.startswith("scipy."):
        return name
    m = re.search(r"importing (\w+)", text)
    if not m:
        return None
    try:                                           # find the file by its short name: scipy/<pkg>/<stem>.*.pyd -> scipy.<pkg>.<stem>
        import scipy                               # noqa: F401  (the package itself imports fine; only extensions are refused)
        from pathlib import Path
        root = Path(scipy.__file__).parent
        for p in root.rglob(m.group(1) + ".*"):
            if p.suffix.lower() in (".pyd", ".so"):
                return "scipy." + ".".join(p.relative_to(root).with_suffix("").with_suffix("").parts)
    except Exception:
        pass
    return None


_PROBE_MODULES = (
    "scipy.signal", "scipy.ndimage", "scipy.fft", "scipy.linalg", "scipy.sparse", "scipy.optimize",
    "librosa", "librosa.core", "librosa.util", "librosa.filters", "librosa.feature", "librosa.onset", "librosa.beat", "librosa.effects",
    "sklearn.cluster", "sklearn.metrics", "sklearn.preprocessing",
)


def _import_everything_the_analysis_uses() -> None:
    """Recent librosa loads its submodules (and through them SciPy's compiled files) lazily, so a bare `import librosa` succeeds and
    a blocked file only shows up in the middle of the first analysis. Import each part now."""
    for name in _PROBE_MODULES:
        importlib.import_module(name)


def install_blocked_extension_fallbacks(probe=None, max_rounds: int = 12) -> list:
    """Windows only. Imports the audio stack; for each SciPy extension that Application Control refuses, installs a replacement
    and retries. Returns the module names that were replaced (empty list: nothing was blocked, or not Windows)."""
    if sys.platform != "win32":
        return []
    probe = probe or _import_everything_the_analysis_uses
    replaced: list = []
    for _ in range(max_rounds):
        try:
            probe()
            break
        except ImportError as e:
            name = _blocked_module_name(e)
            if not name or name in sys.modules and getattr(sys.modules[name], "__samba_pure_python_fallback__", False):
                break                                # not ours to fix (or already replaced and still failing): let the normal error show
            sys.modules[name] = _make_stub(name, _REAL_FALLBACKS.get(name))
            replaced.append(name)
            for k in [k for k in sys.modules if k == "librosa" or k.startswith("librosa.")]:
                sys.modules.pop(k, None)             # drop the half-imported package so the retry starts clean
        except Exception:
            break
    if replaced:
        import logging
        logging.getLogger("samba.analysis").warning("Windows Application Control blocked %s; using built-in replacements.", ", ".join(replaced))
    return replaced
