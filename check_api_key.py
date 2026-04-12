from ai.config import get_google_api_key

key = get_google_api_key()
print(f"API Key Status: {'SET' if key else 'NOT SET'}")
if key:
    print(f"Key starts with: {key[:30]}...")
    print(f"Key length: {len(key)}")
else:
    print("No API key found in environment")

import os
print("\nEnvironment check:")
print(f"GOOGLE_API_KEY: {'SET' if os.getenv('GOOGLE_API_KEY') else 'NOT SET'}")
print(f"GEMINI_API_KEY: {'SET' if os.getenv('GEMINI_API_KEY') else 'NOT SET'}")
