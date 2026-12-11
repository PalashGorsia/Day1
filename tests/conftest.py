import pytest


@pytest.fixture(autouse=True)
def temp_data_dir(tmp_path, monkeypatch):
    from agent import store
    monkeypatch.setattr(store, "_DATA_DIR", tmp_path)
