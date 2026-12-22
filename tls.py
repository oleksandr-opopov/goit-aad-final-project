"""TLS до OpenCode Go через корпоративний проксі (RSK-03). Перевірка сертифіката не вимикається.

OPENCODE_CA_BUNDLE — шлях до PEM-файла з коренем корпоративного CA (той, яким підписує проксі).
Якщо змінна порожня, використовується стандартний набір коренів httpx (certifi).
"""

import os
from pathlib import Path


def ca_verify() -> bool | str:
    path = os.getenv("OPENCODE_CA_BUNDLE", "").strip()
    if not path:
        return True
    if not Path(path).is_file():
        raise FileNotFoundError(f"OPENCODE_CA_BUNDLE: файл не знайдено: {path}")
    return path
