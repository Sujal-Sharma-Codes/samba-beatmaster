"""Every dashboard page renders without an exception (Streamlit AppTest)."""
import os

import pytest

pytest.importorskip("streamlit")
from streamlit.testing.v1 import AppTest

APP = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "dashboard", "app.py")
PAGES = ["1 · Song & tempo", "2 · Features & EDA", "3 · Validation",
         "4 · Game chart", "5 · Player analytics"]


@pytest.mark.parametrize("page", PAGES)
def test_page_renders(page):
    at = AppTest.from_file(APP, default_timeout=180).run()
    [r for r in at.sidebar.radio if r.label == "Page"][0].set_value(page).run()
    assert not at.exception, [str(e.value) for e in at.exception]
