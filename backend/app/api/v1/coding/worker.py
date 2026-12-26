"""Single-case interpreters, isolated from the API process."""
import json
import sqlite3
import sys
from contextlib import closing

LIMIT = 16384


def python_case(code, stdin):
    from pydantic_monty import Monty
    output = []
    size = 0

    def capture(_stream, value):
        nonlocal size
        size += len(value)
        if size > LIMIT:
            raise ValueError("Output limit exceeded")
        output.append(value)

    limits = {"max_feed_duration_secs": 2, "max_memory": 16_000_000, "max_suspensions": 500}
    with Monty(max_processes=1, request_timeout=4) as pool, pool.checkout(limits=limits) as session:
        session.feed_run("lines = stdin.splitlines()\ndef input():\n    return lines.pop(0)", inputs={"stdin": stdin})
        session.feed_run(code + "\nNone", print_callback=capture)
    return "".join(output)


def javascript_case(code, stdin):
    import quickjs
    vm = quickjs.Context()
    vm.set_time_limit(2)
    vm.set_memory_limit(32_000_000)
    vm.eval("const stdin = " + json.dumps(stdin) + ";")
    vm.eval("""
            let output = '';
            const console = {log(...values) {
                output += values.map(String).join(' ') + '\\n';
                if (output.length > 16384) throw Error('Output limit exceeded');
            }};
        """)
    vm.eval(code + "\n;void 0")
    return vm.eval("output.slice(0, 16385)")


def sqlite_case(code, fixture):
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("PRAGMA hard_heap_limit=33554432")
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("PRAGMA max_page_count=256")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 65536)
        db.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
        db.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 64)
        allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_INSERT,
                   sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_TRANSACTION}
        def authorize(action, name, arg, database, source):
            if action == sqlite3.SQLITE_FUNCTION:
                return sqlite3.SQLITE_DENY if arg in {"load_extension", "readfile", "writefile"} else sqlite3.SQLITE_OK
            return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY
        db.set_authorizer(authorize)
        db.executescript(fixture)
        allowed.intersection_update({sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ})
        output = []
        length = 0
        for row in db.execute(code):
            line = "|".join(str(x) if x is not None else "NULL" for x in row)
            length += len(line) + 1
            if length > LIMIT:
                raise ValueError("Output limit exceeded")
            output.append(line)
        return "\n".join(output)


if __name__ == "__main__":
    data = json.load(sys.stdin)
    try:
        runner = {"python": python_case, "javascript": javascript_case, "sql": sqlite_case}[data["language"]]
        output = runner(data["code"], data["input"])
        if len(output) > LIMIT:
            raise ValueError("Output limit exceeded")
        result = {"output": output}
    except (ImportError, OSError) as exc:
        result = {"unavailable": True}
    except Exception as exc:
        result = {"error": str(exc)[:1600] or type(exc).__name__}
    print(json.dumps(result))
