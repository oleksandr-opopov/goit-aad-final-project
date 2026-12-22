"""Маскування PII у спанах Langfuse (E5.1, SEC-14): вміст маскується до експорту, ідентифікатори — ні."""

from types import SimpleNamespace

from observability import mask_otel_spans


def _params(**spans):
    return SimpleNamespace(spans={k: SimpleNamespace(attributes=v) for k, v in spans.items()})


def test_content_attribute_with_email_and_phone_is_masked():
    result = mask_otel_spans(params=_params(s1={"input.value": "мій email ivan@example.com, тел +380671234567"}))
    patch = result.span_patches["s1"]
    text = patch.set_attributes["input.value"]
    assert "ivan@example.com" not in text
    assert "[EMAIL_REDACTED]" in text


def test_session_and_booking_identifiers_are_not_masked():
    # 10-значний session_id хибно виглядає як РНОКПП (Q-31), тож ідентифікатори не маскуються
    attrs = {"langfuse.session.id": "fault-1797945404", "booking.request_id": "1797945404"}
    assert mask_otel_spans(params=_params(s1=attrs)) is None


def test_clean_batch_returns_none_so_export_is_unchanged():
    assert mask_otel_spans(params=_params(s1={"input.value": "Яка погода в Парижі?"})) is None
