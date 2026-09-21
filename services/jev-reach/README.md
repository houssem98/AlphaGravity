# jev-reach

`jev-ultrafast` behind the reach chain, isolated from `gravity-api`.

## Why its own venv

`browser-harness` (jev-ultrafast's browser driver) hard-pins `websockets==15.0.1`.
`gravity-api` runs `websockets 16.0` for the Binance live market WS streams.
Sharing a venv downgrades the live market data path, so this one is separate and
runs out-of-process. `scripts/jev-probe.mjs` row R9 guards that invariant.

## Setup

```bash
cd services/jev-reach
uv venv --python 3.12
uv pip install --python .venv/Scripts/python.exe \
  "jev-ultrafast @ git+https://github.com/browser-use/jev-ultrafast@1231850a0bf1a0c0341fe408ef1668dbbfdfac46"
uv pip install --python .venv/Scripts/python.exe pytest
```

Upstream is installed from a pinned ref and is **never edited**.

## Credentials

`.env` (gitignored) needs:

```
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
```

TypeSafe's direct API is waitlisted; Cloudflare Workers AI serves the same model
as `typesafe/jev`. `DEEPSEEK_API_KEY` already covers the text half — upstream
defaults to `deepseek-chat`, so `TEXT_MODEL_API_KEY` is the only other name to set.

## How the Cloudflare redirect works

Upstream hardcodes `https://api.typesafe.ai/v1/systemone` inside
`jev_ultrafast.model.choose`. It calls `post_json` as a module global resolved at
call time, so `jev_cf.install()` replaces that global — no fork, no vendored
files. Upstream's own test suite stubs the same seam.

```python
import jev_cf
from jev_ultrafast import Agent

jev_cf.install()
with Agent(url, goal) as agent:
    for state in agent.run():
        ...
```

## Tests

```bash
.venv/Scripts/python.exe -m pytest test_jev_cf.py -q
```

10 offline tests, no credentials, no network. One pins upstream's URL literal
against `inspect.getsource(model.choose)` so upstream drift cannot silently
un-route the redirect.

## Limits, from upstream

No shadow DOM, frames, canvas, file upload, pop-up tabs, nested scrolling or
custom keyboard widgets. `DONE` does not mean the task succeeded — upstream says
outcome verification is the caller's job. `browser-harness` drives a real Chrome
over CDP, so there is no headless server story.
