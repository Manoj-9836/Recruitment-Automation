export type CodingQuestionType = "coding" | "sql" | "frontend";

export interface TestCase {
  input: string;
  output: string;
}

export interface CodingQuestion {
  id: string;
  type: CodingQuestionType;
  question: string;
  problem_title: string;
  problem_description: string;
  boilerplate: string;
  test_cases: TestCase[];
  solution_language?: string;
  schema_sql?: string;
}

export interface AssessmentState {
  step: "onboarding" | "ide" | "completed";
  currentQuestionIndex: number;
  submissions: Record<string, string>; // questionId -> code
  results: Record<string, unknown>; // questionId -> evaluation result
}

export type EvalTestResult = {
  test_case: number;
  status: "passed" | "failed";
  message: string;
  input?: string;
  expected_output?: string;
  actual_output?: string;
};

export type EvalResult = {
  score: number;
  passed: number;
  total: number;
  results: EvalTestResult[];
  error?: string;
};

