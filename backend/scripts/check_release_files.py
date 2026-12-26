"""Check the release index without dumping any matching data."""
import re
import subprocess
import sys

blocked = re.compile(r"(^|/)(uploads|node_modules|__pycache__|\.venv|dist)/|(^|/)\.env(?!\.example$)|\.(db(-.*)?|sqlite\d*|log|pyc|pem|key)$|^payload\.json$", re.I)
credential = r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|sk-or-v1-[a-zA-Z0-9]{40,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{36,}"
paths = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")
bad = [path for path in paths if blocked.search(path)]
result = subprocess.run(["git", "grep", "--cached", "-IlE", "-e", credential], capture_output=True)
if result.returncode not in (0, 1):
    sys.exit("Could not scan release index")
bad.extend(result.stdout.decode().splitlines())
if bad:
    sys.exit("Remove private artifacts or credentials from the index: " + ", ".join(bad))
