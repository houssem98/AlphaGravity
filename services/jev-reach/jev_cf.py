"""Route jev-ultrafast's Jev decision call at Cloudflare Workers AI.

Upstream hardcodes ``https://api.typesafe.ai/v1/systemone`` inside
``jev_ultrafast.model.choose`` and its access is waitlisted. Cloudflare serves the
same model as ``typesafe/jev`` with the same systemone contract — ``state`` plus
``questions`` in, ``answers`` with ``choice`` / ``probabilities`` / ``confidence``
out — so only the URL, the bearer and Cloudflare's response envelope differ.

``choose`` calls ``post_json`` as a module global, resolved at call time, so
replacing that global redirects the call and upstream is never forked. Nothing in
this file reimplements HTTP: it delegates to upstream's own ``post_json``, which
already carries the retry policy, the HTTP/2 client and the error handling.

The text-model call in ``field_text`` goes through the same function and is passed
straight through untouched.
"""

import os

import jev_ultrafast.model as model

TYPESAFE_URL = "https://api.typesafe.ai/v1/systemone"
CF_URL = "https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/typesafe/jev"

_upstream_post_json = model.post_json


def post_json(url, key, body):
    """Intercept only the Jev decision call; pass everything else through."""
    if url != TYPESAFE_URL:
        return _upstream_post_json(url, key, body)
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    reply = _upstream_post_json(CF_URL.format(account=account), token, body)
    # Cloudflare wraps every reply in {result, success, errors, messages}. A reply
    # carrying `success: False` must not be unwrapped into something that looks
    # like answers -- upstream's validate_choice would then raise "Invalid
    # TypeSafe response" and hide a Cloudflare-side error behind a model error.
    if isinstance(reply, dict) and "result" in reply:
        if reply.get("success") is False:
            raise RuntimeError(f"Cloudflare returned success=false: {reply.get('errors')}")
        inner = reply["result"]
    else:
        inner = reply
    # choose() reads result["model"] unconditionally; Cloudflare does not send one.
    if isinstance(inner, dict):
        inner.setdefault("model", body.get("model", "typesafe/jev"))
    return inner


def install():
    """Redirect the decision call. Call once, before constructing an Agent."""
    model.post_json = post_json
    # choose() reads os.environ["TYPESAFE_API_KEY"] before post_json runs, so the
    # name has to exist or it raises KeyError on the Cloudflare route. The value is
    # never transmitted: post_json above discards `key` for the Jev call and sends
    # CLOUDFLARE_API_TOKEN instead.
    os.environ.setdefault("TYPESAFE_API_KEY", "unused-on-the-cloudflare-route")
