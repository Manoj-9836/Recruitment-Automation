import requests
import json

url = "http://127.0.0.1:8000/api/v1/interviews/generate-questions"
payload = {
    "jobId": "job-91b662f701",
    "roundName": "Coding Round"
}
headers = {
    "Content-Type": "application/json"
}

try:
    response = requests.post(url, data=json.dumps(payload), headers=headers)
    print(f"Status Code: {response.status_code}")
    # Inspect if it's a valid dict and has 'questions'
    data = response.json()
    if data and isinstance(data, dict):
        print(f"Top-level keys: {list(data.keys())}")
        if "questions" in data:
            print(f"Number of questions: {len(data['questions'])}")
        else:
            print("CRITICAL: 'questions' key missing in response!")
    else:
        print(f"CRITICAL: Response is not a dict! Type: {type(data)}")
except Exception as e:
    print(f"Error: {e}")
