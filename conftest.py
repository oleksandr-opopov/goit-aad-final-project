"""Спільні фікстури тестів. Сховище стану: PostgreSQL, якщо задано TEST_POSTGRES_URL, інакше файл SQLite.

Для PostgreSQL кожен тест працює у власній схемі, яку видаляє після завершення. Той самий набір тестів
перевіряє обидва бекенди, тож відмінність між ними не ховається.
"""

import os
import uuid

import psycopg
import pytest


@pytest.fixture
def store_target(tmp_path):
    base = os.getenv("TEST_POSTGRES_URL", "").strip()
    if not base:
        yield str(tmp_path / "store.db")
        return
    schema = "t_" + uuid.uuid4().hex[:12]
    with psycopg.connect(base, autocommit=True) as conn:
        conn.execute(f"CREATE SCHEMA {schema}")
    sep = "&" if "?" in base else "?"
    try:
        yield f"{base}{sep}options=-csearch_path%3D{schema}"
    finally:
        with psycopg.connect(base, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA {schema} CASCADE")
