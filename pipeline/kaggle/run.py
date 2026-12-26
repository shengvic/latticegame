#!/usr/bin/env python
"""Runs the GPU stages of the asset pipeline as private Kaggle kernels.

  python run.py push <stage> [--as <name>] [--gpu t4|p100|none] [--source <name> ...] [--dataset <slug> ...] [--set KEY=VALUE ...]
  python run.py status <stage>
  python run.py log <stage> [--tail N] [--out FILE] [--grep REGEX]
  python run.py fetch <dataset-slug> <dir>          download and unpack one of the account's datasets
  python run.py datasets [<text>]                   list the account's datasets whose name contains <text> (newest first)

A stage is pipeline/kaggle/<stage>/<stage>.py; the kernel is called lattice-<name> (name = stage unless --as is given, so the
same stage can run as several kernels; status and log take that name). At push time it is copied to pipeline/work/kaggle/<name>/ with
  @USER@                 replaced by the Kaggle user name,
  "@INLINE:<file>@"      replaced by the text of <file> (relative to the stage folder) as a string literal,
  @KEY@                  replaced by VALUE for every --set KEY=VALUE.
The built folder (which contains the user name) stays in pipeline/work, outside version control.
Keep calls sparse: every command is one or two API requests, and the API rate-limits bursts.
"""
import argparse, io, json, os, pathlib, re, sys, zipfile

HERE = pathlib.Path(__file__).resolve().parent
WORK = HERE.parent / "work" / "kaggle"
sys.path.insert(0, str(HERE))
import kg  # noqa: E402  (switches the API host and supplies the placeholder token)

GPU = {"t4": "NvidiaTeslaT4", "p100": "NvidiaTeslaP100", "none": None}


def user():
    f = HERE / ".kg_user"
    name = os.environ.get("KG_USER") or (f.read_text().strip() if f.exists() else None)
    if not name:
        sys.exit("no user name yet: run `python kg.py hello` first")
    return name


def client():
    kg.prime_cache(user())
    from kaggle.api.kaggle_api_extended import KaggleApi
    api = KaggleApi()
    api.authenticate()
    return api


def slug(stage):
    return f"lattice-{stage}"


def build(stage, name, gpu, sources, datasets, sets):
    src = HERE / stage / f"{stage}.py"
    text = src.read_text(encoding="utf-8")
    text = re.sub(r'"@INLINE:([^@"]+)@"', lambda m: repr((src.parent / m.group(1)).read_text(encoding="utf-8")), text)
    for k, v in sets.items():
        text = text.replace(f"@{k}@", v)
    text = text.replace("@USER@", user())
    left = sorted(set(re.findall(r"@[A-Z_]+@", text)))
    if left:
        sys.exit(f"unfilled placeholders: {left}")
    out = WORK / name
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{stage}.py").write_text(text, encoding="utf-8")
    meta = {
        "id": f"{user()}/{slug(name)}", "title": slug(name), "code_file": f"{stage}.py",
        "language": "python", "kernel_type": "script", "is_private": "true",
        "enable_gpu": "true" if GPU[gpu] else "false", "enable_internet": "true",
        "dataset_sources": [f"{user()}/{d}" if "/" not in d else d for d in datasets], "competition_sources": [],
        "kernel_sources": [f"{user()}/{slug(s)}" for s in sources], "model_sources": [],
    }
    if GPU[gpu]:
        meta["machine_shape"] = GPU[gpu]
    (out / "kernel-metadata.json").write_text(json.dumps(meta, indent=1))
    return out, len(text)


def decode_log(raw):
    try:
        rows = json.loads(raw)
        if isinstance(rows, list):
            return "".join(r.get("data", "") if isinstance(r, dict) else str(r) for r in rows)
    except Exception:
        pass
    return raw


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["push", "status", "log", "fetch", "datasets"])
    ap.add_argument("stage", nargs="?", default="")
    ap.add_argument("dest", nargs="?")
    ap.add_argument("--gpu", default="t4", choices=list(GPU))
    ap.add_argument("--as", dest="name")
    ap.add_argument("--source", action="append", default=[])
    ap.add_argument("--dataset", action="append", default=[])
    ap.add_argument("--set", action="append", default=[])
    ap.add_argument("--tail", type=int, default=0)
    ap.add_argument("--out")
    ap.add_argument("--grep")
    a = ap.parse_args()

    if a.cmd == "push":
        name = a.name or a.stage
        folder, size = build(a.stage, name, a.gpu, a.source, a.dataset, dict(s.split("=", 1) for s in a.set))
        r = client().kernels_push(str(folder))
        print(f"pushed {slug(name)} ({size} chars, gpu {a.gpu}): version {getattr(r, 'version_number', '?')} error {getattr(r, 'error', None)!r} "
              f"invalid: datasets {getattr(r, 'invalid_dataset_sources', None)} kernels {getattr(r, 'invalid_kernel_sources', None)}")
    elif a.cmd == "status":
        r = client().kernels_status(f"{user()}/{slug(a.stage)}")
        print(getattr(r, "status", r), getattr(r, "failure_message", "") or "")
    elif a.cmd == "log":
        text = decode_log(client().kernels_logs(f"{user()}/{slug(a.stage)}"))
        if a.out:
            pathlib.Path(a.out).write_text(text, encoding="utf-8")
            print(f"{len(text)} chars -> {a.out}")
        else:
            if a.grep:
                text = "\n".join(l for l in text.splitlines() if re.search(a.grep, l))
            print("\n".join(text.splitlines()[-a.tail:]) if a.tail else text)
    elif a.cmd == "datasets":
        rows = client().dataset_list(mine=True, search=a.stage or "lattice") or []
        for d in sorted(rows, key=lambda d: str(getattr(d, "last_updated", "")), reverse=True):
            print(str(getattr(d, "ref", d)).split("/")[-1], getattr(d, "last_updated", ""), getattr(d, "total_bytes", ""))
        print(len(rows), "datasets")
    elif a.cmd == "fetch":
        import requests
        dest = pathlib.Path(a.dest or ".")
        dest.mkdir(parents=True, exist_ok=True)
        r = requests.get(f"https://www.kaggle.com/api/v1/datasets/download/{user()}/{a.stage}",
                         headers={"Authorization": f"Bearer {kg.DUMMY}"}, timeout=1800)
        if r.status_code != 200:
            sys.exit(f"download failed: HTTP {r.status_code} {r.text[:200]}")
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            z.extractall(dest)
            print(f"{len(r.content) / 1e6:.1f} MB, {len(z.namelist())} files -> {dest}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:                                  # an API refusal: say what the server said, without a traceback
        r = getattr(e, "response", None)
        if r is None:
            raise
        limits = {k: v for k, v in r.headers.items() if k.lower() == "retry-after" or "ratelimit" in k.lower()}
        sys.exit(f"HTTP {r.status_code} from {r.url.split('/')[-1]} {limits or ''} {r.text[:300]!r}")
