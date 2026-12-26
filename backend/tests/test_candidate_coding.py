import asyncio
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from app.api.v1.coding import executor
from app.api.v1.coding.executor import evaluate_submission
from app.api.v1.coding.sandbox import runner as compiled_runner


def run(code, cases, language="python", schema=None):
    return asyncio.run(evaluate_submission("sql" if language == "sql" else "coding",
                                          code, cases, schema, language))


class CandidateCodeExecutionTests(unittest.TestCase):
    def test_python_pass_and_wrong_output(self):
        result = run("print(sum(map(int, input().split())))",
                     [{"input": "2 5", "output": "7"}, {"input": "4", "output": "8"}])
        self.assertEqual((result["passed"], result["score"]), (1, 50))
        self.assertEqual(result["results"][1]["actual_output"], "4")
        self.assertEqual(result["results"][1]["message"], "Wrong answer")

    def test_runtime_error_is_not_an_accepted_empty_answer(self):
        result = run("print(1/0)", [{"input": "", "output": ""}])
        self.assertEqual(result["passed"], 0)
        self.assertIn("zero", result["results"][0]["message"].lower())

    def test_javascript_custom_input_runs_without_an_expected_value(self):
        result = run("console.log(Number(stdin) * 2)", [{"input": "21"}], "javascript")
        self.assertEqual(result["results"][0]["actual_output"], "42")
        self.assertIsNone(result["results"][0]["expected_output"])

    def test_sql_uses_fresh_fixtures_per_case(self):
        result = run("SELECT SUM(n) FROM orders", [
            {"input": "INSERT INTO orders VALUES (5),(8);", "output": "13"},
            {"input": "INSERT INTO orders VALUES (4);", "output": "4"},
        ], "sql", "CREATE TABLE orders(n INTEGER);")
        self.assertEqual(result["passed"], 2)

    def test_unfinished_program_returns_control(self):
        result = run("while (true) {}", [{"input": ""}], "javascript")
        self.assertEqual(result["passed"], 0)

    def test_compiled_languages_use_the_container_runner(self):
        for language in ("c", "cpp", "java"):
            with self.subTest(language=language), patch.object(
                executor,
                "_run_compiled_cases",
                return_value=[{"output": "7"}, {"output": "14"}],
            ) as compiled:
                result = run(
                    "candidate code",
                    [{"input": "", "output": "7"}, {"input": "", "output": "14"}],
                    language,
                )
            self.assertEqual(result["passed"], 2)
            compiled.assert_called_once_with(
                language,
                "candidate code",
                [{"input": "", "output": "7"}, {"input": "", "output": "14"}],
            )

    def test_compiled_runner_uses_isolated_docker_settings(self):
        completed = subprocess.CompletedProcess(
            args=["docker"], returncode=0, stdout=b'{"results":[{"output":"42"}]}', stderr=b""
        )
        with patch.object(executor.subprocess, "run", return_value=completed) as docker_run:
            result = executor._run_compiled_cases(
                "java", "public class Main {}", [{"input": "input"}]
            )

        self.assertEqual(result, [{"output": "42"}])
        command = docker_run.call_args.args[0]
        for setting in (
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=32",
            "--memory=384m",
        ):
            self.assertIn(setting, command)
        tmpfs_options = command[command.index("--tmpfs") + 1]
        self.assertIn("exec", tmpfs_options.split(","))
        self.assertEqual(
            json.loads(docker_run.call_args.kwargs["input"]),
            {"language": "java", "code": "public class Main {}", "tests": [{"input": "input"}]},
        )

    def test_compiled_runner_reports_a_missing_runtime(self):
        completed = subprocess.CompletedProcess(
            args=["docker"], returncode=125, stdout=b"", stderr=b"image not found"
        )
        with patch.object(executor.subprocess, "run", return_value=completed):
            with self.assertRaises(HTTPException) as raised:
                executor._run_compiled_cases("c", "int main() {}", [{"input": ""}])
        self.assertEqual(raised.exception.status_code, 503)

    def test_compiled_worker_selects_the_requested_compiler(self):
        compilers = {
            "c": ("gcc", "main.c"),
            "cpp": ("g++", "main.cpp"),
            "java": ("javac", "Main.java"),
        }
        for language, (compiler, filename) in compilers.items():
            with self.subTest(language=language), tempfile.TemporaryDirectory() as folder:
                with patch.object(compiled_runner, "WORKDIR", Path(folder)), patch.object(
                    compiled_runner,
                    "_run",
                    side_effect=[{"output": ""}, {"output": "ok"}, {"output": "ok"}],
                ) as run_process:
                    result = compiled_runner.evaluate(
                        {
                            "language": language,
                            "code": "source",
                            "tests": [{"input": "first"}, {"input": "second"}],
                        }
                    )
                self.assertEqual(result, {"results": [{"output": "ok"}, {"output": "ok"}]})
                self.assertEqual((Path(folder) / filename).read_text(encoding="utf-8"), "source")
                self.assertEqual(run_process.call_args_list[0].args[0][0], compiler)
                self.assertEqual(len(run_process.call_args_list), 3)
