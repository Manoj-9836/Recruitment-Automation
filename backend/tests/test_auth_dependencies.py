import asyncio
import unittest

from fastapi import HTTPException

from app.api.dependencies import decode_access_token, require_hr
from app.utils.token_manager import get_token_manager


class AuthDependencyTests(unittest.TestCase):
    def test_hr_access_token_is_accepted_by_hr_guard(self) -> None:
        token = get_token_manager().create_hr_access_token("hr-1", "hr@company.com")
        principal = decode_access_token(token)

        self.assertIsNotNone(principal)
        self.assertEqual(principal.role, "hr")
        self.assertEqual(asyncio.run(require_hr(principal)), principal)

    def test_candidate_token_cannot_pass_hr_guard(self) -> None:
        tokens = get_token_manager().create_tokens("candidate-1", "candidate@example.com")
        principal = decode_access_token(tokens.access_token)

        self.assertIsNotNone(principal)
        self.assertEqual(principal.role, "candidate")
        with self.assertRaises(HTTPException) as error:
            asyncio.run(require_hr(principal))
        self.assertEqual(error.exception.status_code, 403)

    def test_refresh_token_cannot_authenticate_api_requests(self) -> None:
        tokens = get_token_manager().create_tokens("candidate-1", "candidate@example.com")

        self.assertIsNone(decode_access_token(tokens.refresh_token))


if __name__ == "__main__":
    unittest.main()
