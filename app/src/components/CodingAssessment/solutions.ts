import type { CodingQuestion } from "./types";
export type Solution = {language:string; code:string};
export const starters:Record<string,string> = {
  c:"#include <stdio.h>\n\nint main(void) {\n    return 0;\n}\n",
  cpp:"#include <iostream>\nusing namespace std;\n\nint main() {\n    return 0;\n}\n",
  java:"import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n    }\n}\n",
  python:"# Read one line with input() and write your answer with print().\n",
  javascript:"// Read the input string from stdin and write with console.log().\n",
  sql:"-- Write a SELECT query against the provided tables.\n"
};
export function defaultSolution(q:CodingQuestion):Solution {
  const requestedLanguage = q.solution_language;
  const programmingLanguage = requestedLanguage === "c" || requestedLanguage === "cpp" ||
    requestedLanguage === "java" || requestedLanguage === "python"
    ? requestedLanguage
    : "python";
  const language = q.type==="sql" ? "sql" : q.type==="frontend" ? "javascript" : programmingLanguage;
  const code = q.boilerplate && (!q.solution_language || q.solution_language === language)
    ? q.boilerplate
    : starters[language];
  return {language, code};
}
