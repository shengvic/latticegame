"""Retry the Kaggle Hello call, honoring Retry-After, until it succeeds (or gives up)."""
import json, pathlib, sys, time
import kg
deadline = time.time() + float(sys.argv[1]) if len(sys.argv) > 1 else time.time() + 5400
attempt = 0
while time.time() < deadline:
    attempt += 1
    try:
        code, retry, text = kg.hello()
    except Exception as e:
        code, retry, text = -1, None, repr(e)
    stamp = time.strftime("%H:%M:%S", time.gmtime())
    if code == 200:
        name = json.loads(text).get("userName")
        (pathlib.Path(kg.HERE) / ".kg_user").write_text(name or "")
        print(f"{stamp} OK after {attempt} attempts; user resolved: {bool(name)}")
        sys.exit(0)
    wait = min(900, int(retry) + 25) if (retry and str(retry).isdigit()) else 240
    print(f"{stamp} attempt {attempt}: {code} retry-after={retry} -> sleeping {wait}s", flush=True)
    time.sleep(wait)
print("gave up")
sys.exit(1)
