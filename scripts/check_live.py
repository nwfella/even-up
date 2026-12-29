import hashlib, json, subprocess, time, urllib.request, sys

REPO = "nwfella/even-up"
URL = "https://nwfella.github.io/even-up/"

def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout.strip()

# 1. wait for the Pages build
status = None
for i in range(30):
    raw = sh('gh api repos/%s/pages' % REPO)
    try:
        status = json.loads(raw).get("status")
    except Exception:
        status = "?"
    print("build poll %d: %s" % (i, status))
    if status == "built":
        break
    time.sleep(10)

# 2. the committed blob is what Pages serves
blob = subprocess.run("git show HEAD:index.html", shell=True, capture_output=True).stdout
want = hashlib.sha256(blob).hexdigest()
print("committed blob", len(blob), want)
got = None
for i in range(30):
    try:
        req = urllib.request.Request(URL + "?v=%d" % i, headers={"Cache-Control": "no-cache", "User-Agent": "Mozilla/5.0"})
        data = urllib.request.urlopen(req, timeout=25).read()
        got = hashlib.sha256(data).hexdigest()
        print("fetch %d: %d bytes %s %s" % (i, len(data), got, "MATCH" if got == want else "different"))
        if got == want:
            break
    except Exception as e:
        print("fetch %d failed: %r" % (i, e))
    time.sleep(10)

if got != want:
    print("MISMATCH after polling")
    sys.exit(1)
data = urllib.request.urlopen(urllib.request.Request(URL + "?final=1", headers={"User-Agent": "Mozilla/5.0"}), timeout=25).read().decode("utf-8", "replace")
print("served markers:", "<title>EVEN UP" in data, "CORE-START" in data, "evenup/g/" in data, len(data))
print("OK live bytes == committed blob")
