"""Contract between the NestJS API (which signs tenant contexts) and this service (which verifies them)."""
import json
from pathlib import Path

import pytest
from fastapi import HTTPException

from app.config import Settings
from app.tenant import sign_context, verify_context

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "api-signed-context.json").read_text())


def settings() -> Settings:
    return Settings(ai_service_token=FIXTURE["secret"])


def test_accepts_a_context_signed_by_the_api():
    now = FIXTURE["payload"]["exp"] - 10
    ctx = verify_context(FIXTURE["token"], settings(), now=now)
    assert ctx.school_id == FIXTURE["payload"]["schoolId"]
    assert ctx.user_id == FIXTURE["payload"]["userId"]
    assert ctx.roles == tuple(FIXTURE["payload"]["roles"])


def test_reference_signer_matches_the_api_byte_for_byte():
    assert sign_context(FIXTURE["payload"], FIXTURE["secret"]) == FIXTURE["token"]


def test_api_context_is_refused_once_expired_or_too_far_ahead():
    exp = FIXTURE["payload"]["exp"]
    with pytest.raises(HTTPException):
        verify_context(FIXTURE["token"], settings(), now=exp + 1)
    with pytest.raises(HTTPException):
        verify_context(FIXTURE["token"], settings(), now=exp - 3600)


def test_api_context_is_refused_under_another_secret():
    with pytest.raises(HTTPException):
        verify_context(FIXTURE["token"], Settings(ai_service_token="x" * 40), now=FIXTURE["payload"]["exp"] - 10)


@pytest.mark.parametrize("bad", ["", "no-dot", "a.b.c", "....", "eyJ9.AAAA"])
def test_malformed_headers_are_refused(bad):
    with pytest.raises(HTTPException):
        verify_context(bad, settings(), now=FIXTURE["payload"]["exp"] - 10)
