import json
import subprocess
import sys
from pathlib import Path

MAX_CODE_LENGTH = 20000
MAX_INPUT_LENGTH = 8000
MAX_OUTPUT_LENGTH = 16384
MAX_TEST_CASES = 12
WORKDIR = Path("/tmp")
ENV = {"HOME": "/tmp", "LANG": "C.UTF-8", "PATH": "/usr/bin:/bin"}


def _run(command, stdin=None, timeout=8):
    try:
        process = subprocess.run(
            command,
            input=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=WORKDIR,
            env=ENV,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"error": "Time limit exceeded"}
    except OSError:
        return {"error": "The language runtime is unavailable."}

    stderr = process.stderr.decode("utf-8", errors="replace").strip()
    if process.returncode:
        return {"error": stderr[:1600] or f"Process exited with code {process.returncode}."}
    if len(process.stdout) > MAX_OUTPUT_LENGTH:
        return {"error": "Output limit exceeded"}
    return {"output": process.stdout.decode("utf-8", errors="replace")}


def evaluate(data):
    language = data.get("language")
    code = data.get("code")
    tests = data.get("tests")
    if language not in {"c", "cpp", "java"}:
        return {"error": "Unsupported compiled language."}
    if not isinstance(code, str) or len(code) > MAX_CODE_LENGTH:
        return {"error": "Code exceeds the allowed size."}
    if not isinstance(tests, list) or not tests or len(tests) > MAX_TEST_CASES:
        return {"error": "Invalid test case list."}
    if any(
        not isinstance(test, dict)
        or not isinstance(test.get("input"), str)
        or len(test["input"]) > MAX_INPUT_LENGTH
        for test in tests
    ):
        return {"error": "A test input exceeds the allowed size."}

    if language == "c":
        source = WORKDIR / "main.c"
        executable = WORKDIR / "main"
        source.write_text(code, encoding="utf-8")
        compiled = _run(
            ["gcc", "-std=c17", "-O1", "-pipe", str(source), "-o", str(executable)],
            timeout=10,
        )
        command = [str(executable)]
    elif language == "cpp":
        source = WORKDIR / "main.cpp"
        executable = WORKDIR / "main"
        source.write_text(code, encoding="utf-8")
        compiled = _run(
            ["g++", "-std=c++17", "-O1", "-pipe", str(source), "-o", str(executable)],
            timeout=15,
        )
        command = [str(executable)]
    else:
        source = WORKDIR / "Main.java"
        source.write_text(code, encoding="utf-8")
        compiled = _run([
            "javac", "-J-Xmx128m", "-J-XX:ActiveProcessorCount=1",
            "-encoding", "UTF-8", "-d", str(WORKDIR), str(source),
        ], timeout=18)
        command = [
            "java", "-Xmx96m", "-Xss256k", "-XX:ActiveProcessorCount=1",
            "-cp", str(WORKDIR), "Main",
        ]

    if "error" in compiled:
        return compiled
    timeout = 5 if language == "java" else 3
    return {
        "results": [
            _run(command, stdin=test["input"].encode("utf-8"), timeout=timeout)
            for test in tests
        ]
    }


if __name__ == "__main__":
    try:
        result = evaluate(json.load(sys.stdin))
    except Exception as error:
        result = {"error": str(error)[:1600] or type(error).__name__}
    print(json.dumps(result))
