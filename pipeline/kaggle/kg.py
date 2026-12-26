"""Thin wrapper around the official Kaggle client for this sandbox.

The session's egress proxy injects the real Kaggle credential on www.kaggle.com, so:
  * the API host is switched from api.kaggle.com to www.kaggle.com/api (same RPC routes),
  * a placeholder token in the expected format is supplied (the proxy replaces the header),
  * the username is taken from KG_USER (written once to .kg_user after a Hello call).
Usage: python kg.py <kaggle cli args...>   e.g.  python kg.py kernels status user/slug
       python kg.py hello                  prints the authenticated username
"""
import hashlib, json, os, sys, time, pathlib

HERE = pathlib.Path(__file__).resolve().parent
DUMMY = "KGAT_" + "0" * 32
os.environ.setdefault("KAGGLE_API_TOKEN", DUMMY)

import kagglesdk.kaggle_env as kenv
kenv._env_to_endpoint[kenv.KaggleEnv.PROD] = "https://www.kaggle.com/api"


def hello():
    import requests
    r = requests.post("https://www.kaggle.com/api/v1/api.v1.DiagnosticsService/Hello", json={},
                      headers={"Authorization": f"Bearer {DUMMY}"}, timeout=60)
    return r.status_code, r.headers.get("Retry-After"), r.text[:500]


def prime_cache(username):
    cfg = pathlib.Path.home() / ".kaggle"
    cfg.mkdir(exist_ok=True)
    entry = {"token_sha256": hashlib.sha256(DUMMY.encode()).hexdigest(), "username": username,
             "cached_at": int(time.time()), "expires_at": None}
    (cfg / "access_token_cache.json").write_text(json.dumps(entry))


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "hello":
        code, retry, text = hello()
        print(code, "retry-after:", retry, text)
        try:
            name = json.loads(text).get("userName")
        except Exception:
            name = None
        if name:
            (HERE / ".kg_user").write_text(name)
        sys.exit(0 if code == 200 else 1)
    user = os.environ.get("KG_USER") or ((HERE / ".kg_user").read_text().strip() if (HERE / ".kg_user").exists() else None)
    if not user:
        sys.exit("no username yet: run `python kg.py hello` first")
    prime_cache(user)
    from kaggle.cli import main
    sys.argv = ["kaggle"] + sys.argv[1:]
    main()
