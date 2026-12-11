"""
Keep librosa's compiled (numba) code in a folder inside the project, so it survives restarts and never depends on a read-only
site-packages directory. The first analysis on a computer compiles it (about 10 s here, minutes on a slow laptop); afterwards the
compiled code is loaded from this folder. Must run before numba / librosa are imported, hence in the package's __init__.
An explicit NUMBA_CACHE_DIR set by the user wins.
"""
import os

# Do this before importing librosa (and therefore SciPy). Some Windows
# Application Control policies block SciPy's optional native PAVA extension;
# Samba only needs the ordinary SciPy routines, so provide a Python fallback.
from .scipy_compat import install_windows_pava_fallback

install_windows_pava_fallback()

os.environ.setdefault("NUMBA_CACHE_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "numba_cache"))

# Windows only: if Application Control refuses ANOTHER SciPy native file (e.g. scipy.signal._sosfilt), supply a replacement and go on.
# Must come after NUMBA_CACHE_DIR is set (it imports librosa).
from .scipy_compat import install_blocked_extension_fallbacks

install_blocked_extension_fallbacks()
