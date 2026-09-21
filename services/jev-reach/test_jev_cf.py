"""Offline proof that the Cloudflare redirect works. No credentials, no network.

Every test replaces jev_cf._upstream_post_json with a recorder, so nothing here
reaches Cloudflare or TypeSafe. What it proves is the part that has to be right
before a token is worth spending: the URL is rewritten, the Cloudflare token is
the bearer, the envelope is unwrapped, and the text-model call is left alone.
"""

import os

import pytest

import jev_cf
import jev_ultrafast.model as model

ANSWERS = {"operation": {"choice": "DONE", "probabilities": {"DONE": 1.0}, "confidence": 0.9}}


@pytest.fixture
def calls(monkeypatch):
    seen = []

    def recorder(url, key, body):
        seen.append({"url": url, "key": key, "body": body})
        return {"result": {"answers": ANSWERS}, "success": True, "errors": [], "messages": []}

    monkeypatch.setattr(jev_cf, "_upstream_post_json", recorder)
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct-123")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "cf-token-abc")
    return seen


def test_decision_call_is_redirected_to_cloudflare(calls):
    jev_cf.post_json(jev_cf.TYPESAFE_URL, "typesafe-key", {"model": "jev-latest"})
    assert calls[0]["url"] == "https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/typesafe/jev"


def test_cloudflare_token_replaces_the_typesafe_key(calls):
    jev_cf.post_json(jev_cf.TYPESAFE_URL, "typesafe-key", {"model": "jev-latest"})
    assert calls[0]["key"] == "cf-token-abc"
    assert "typesafe-key" not in calls[0].values()


def test_body_is_forwarded_unchanged(calls):
    body = {"model": "jev-latest", "state": {"page": {}}, "questions": {"operation": {}}}
    jev_cf.post_json(jev_cf.TYPESAFE_URL, "k", body)
    assert calls[0]["body"] == body


def test_envelope_is_unwrapped_to_the_systemone_shape(calls):
    out = jev_cf.post_json(jev_cf.TYPESAFE_URL, "k", {"model": "jev-latest"})
    assert out["answers"] == ANSWERS
    assert "result" not in out


def test_missing_model_is_defaulted_because_choose_reads_it(calls):
    out = jev_cf.post_json(jev_cf.TYPESAFE_URL, "k", {"model": "jev-latest"})
    assert out["model"] == "jev-latest"


def test_a_failed_envelope_raises_instead_of_looking_like_answers(monkeypatch):
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct-123")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "cf-token-abc")
    monkeypatch.setattr(
        jev_cf,
        "_upstream_post_json",
        lambda url, key, body: {"result": None, "success": False, "errors": [{"code": 7000}]},
    )
    with pytest.raises(RuntimeError, match="success=false"):
        jev_cf.post_json(jev_cf.TYPESAFE_URL, "k", {"model": "jev-latest"})


def test_text_model_call_passes_through_untouched(calls):
    jev_cf.post_json("https://api.deepseek.com/v1/chat/completions", "deepseek-key", {"model": "deepseek-chat"})
    assert calls[0]["url"] == "https://api.deepseek.com/v1/chat/completions"
    assert calls[0]["key"] == "deepseek-key"


def test_install_replaces_the_module_global_choose_resolves(monkeypatch):
    monkeypatch.setattr(model, "post_json", jev_cf._upstream_post_json)
    jev_cf.install()
    assert model.post_json is jev_cf.post_json


def test_install_supplies_the_key_choose_reads_before_post_json(monkeypatch):
    monkeypatch.delenv("TYPESAFE_API_KEY", raising=False)
    monkeypatch.setattr(model, "post_json", jev_cf._upstream_post_json)
    jev_cf.install()
    # choose() does os.environ["TYPESAFE_API_KEY"] before calling post_json, so the
    # name must exist; its value must never be a real credential.
    assert os.environ["TYPESAFE_API_KEY"] == "unused-on-the-cloudflare-route"


def test_the_upstream_call_site_still_matches_the_url_we_intercept():
    # If upstream ever changes that literal, the redirect silently stops firing and
    # every decision call goes to TypeSafe with a junk key. Pin it to the source.
    import inspect

    assert jev_cf.TYPESAFE_URL in inspect.getsource(model.choose)
