import unittest

from app.api.v1.jobs.router import _normalize_application_url


class ApplicationUrlTests(unittest.TestCase):
    def test_adds_https_to_protocol_less_profile_url(self) -> None:
        self.assertEqual(
            _normalize_application_url("www.linkedin.com/in/mkmanoj-dev"),
            "https://www.linkedin.com/in/mkmanoj-dev",
        )

    def test_preserves_valid_portfolio_url(self) -> None:
        self.assertEqual(
            _normalize_application_url("https://manoj-kumar-dev-502.vercel.app/"),
            "https://manoj-kumar-dev-502.vercel.app/",
        )

    def test_rejects_non_http_url(self) -> None:
        with self.assertRaises(ValueError):
            _normalize_application_url("ftp://example.com/profile")
