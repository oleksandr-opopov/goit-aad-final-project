"""Калькулятор `calculate` — локальний LangChain-tool оркестратора (DOMAIN §61, REQUIREMENTS §14).

Не MCP: навмисно, щоб MCP-сервер мав 5 tools. Вираз розбирається через ast, без eval.
Дозволено лише числа та оператори + - * / ** %, унарний мінус і дужки.
"""

import ast
import operator

from langchain_core.tools import tool

_BIN = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.Mod: operator.mod,
}
_MAX_POW = 100  # ponytail: захист від гігантських степенів; достатньо для сум подорожей


def _eval_node(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _eval_node(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return node.value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        value = _eval_node(node.operand)
        return value if isinstance(node.op, ast.UAdd) else -value
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
        left, right = _eval_node(node.left), _eval_node(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > _MAX_POW:
            raise ValueError("степінь занадто велика")
        return _BIN[type(node.op)](left, right)
    raise ValueError(f"недозволений елемент виразу: {type(node).__name__}")


def safe_eval(expression: str) -> float:
    """Обчислює арифметичний вираз без eval. ValueError для всього недозволеного."""
    if len(expression) > 200:
        raise ValueError("вираз задовгий")
    try:
        tree = ast.parse(expression.strip(), mode="eval")
    except SyntaxError as exc:
        raise ValueError(f"синтаксична помилка: {exc.msg}") from exc
    return _eval_node(tree)


@tool
def calculate(expression: str) -> str:
    """Обчислює арифметичний вираз, наприклад '100 * 1.087 + 20'. Повертає число або помилку."""
    try:
        return str(round(safe_eval(expression), 6))
    except (ValueError, ZeroDivisionError, OverflowError) as exc:
        return f"помилка: {exc}"
