from ai.pipelines.application_evaluation import _extract_urls

# Test various URL formats
test_texts = [
    "linkedin.com/in/johndoe github.com/johndoe portfolio.johndev.com",  # No protocol
    "https://linkedin.com/in/johndoe https://github.com/johndoe https://portfolio.johndev.com",  # With https
    "Visit my portfolio at johndev.com or check github.com/johndoe for code",  # Mixed
]

for i, text in enumerate(test_texts, 1):
    urls = _extract_urls(text)
    print(f"Test {i}: {text[:60]}...")
    print(f"  Found URLs: {urls if urls else 'NONE'}")
    print()
