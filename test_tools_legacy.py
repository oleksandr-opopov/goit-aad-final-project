"""Тести калькулятора без eval (T-206, SEC-10 для вводу LLM)."""

import pytest

from tools_legacy import calculate, safe_eval


@pytest.mark.parametrize(
    "expr, expected",
    [("2 + 3 * 4", 14), ("(2 + 3) * 4", 20), ("2 ** 10", 1024), ("-5 + 2", -3), ("7 % 4", 3), ("100 / 8", 12.5)],
)
def test_arithmetic(expr, expected):
    assert safe_eval(expr) == expected


@pytest.mark.parametrize(
    "malicious",
    ["__import__('os').system('echo x')", "open('/etc/passwd')", "().__class__", "1 if True else 2", "'a' * 3", "True + 1"],
)
def test_rejects_code_and_names(malicious):
    with pytest.raises(ValueError):
        safe_eval(malicious)


def test_rejects_huge_power_and_long_input():
    with pytest.raises(ValueError):
        safe_eval("2 ** 1000")
    with pytest.raises(ValueError):
        safe_eval("1+" * 150 + "1")


def test_langchain_tool_returns_error_text_instead_of_raising():
    assert calculate.name == "calculate"
    assert calculate.invoke({"expression": "1/0"}).startswith("помилка")
    assert calculate.invoke({"expression": "100 * 1.087"}) == "108.7"
