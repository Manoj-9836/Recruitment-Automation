import os
import requests
import json
from dotenv import load_dotenv
import traceback # For detailed error logging

class InterviewManager:
    """
    Manages the AI interaction for the interview using direct HTTP requests.
    Handles variable interview length and structured question flow.
    """

    def __init__(self):
        """
        Loads the API key and sets up model names.
        """
        load_dotenv()
        try:
            self.api_key = os.environ.get("GOOGLE_API_KEY")
            if not self.api_key:
                raise ValueError("GOOGLE_API_KEY not found in .env file")

            # --- MODEL NAMES ---
            # Use 'gemini-pro' as the reliable standard model.
            # Change ONLY if you confirm via API docs or testing another model works for your key.
            self.chat_model = 'gemini-2.5-flash'
            self.analysis_model = 'gemini-2.5-flash'
            # --- END MODEL NAMES ---

            self.base_url = "generativelanguage.googleapis.com/v1beta"
            print(f"InterviewManager (HTTP) initialized with model: {self.chat_model}.")
        except Exception as e:
            print(f"Error initializing InterviewManager: {e}")
            self.api_key = None

    def _call_gemini_api(self, model_name, contents, is_chat=False):
        """
        Helper function to make a direct HTTP call to the Gemini API.
        """
        if not self.api_key:
            print("Error: API Key not configured.")
            return {"error": "API Key not configured"}

        # Construct the API URL
        url = f"https://{self.base_url}/models/{model_name}:generateContent"

        # Prepare payload and headers
        payload = {"contents": contents}
        headers = {'Content-Type': 'application/json'}
        params = {'key': self.api_key} # API key as query parameter

        # Make the API call
        try:
            response = requests.post(url, headers=headers, params=params, data=json.dumps(payload), timeout=120) # Added timeout
            response.raise_for_status() # Raise HTTPError for bad responses (4xx or 5xx)
            return response.json()
        except requests.exceptions.RequestException as e:
            print(f"HTTP Request Error: {e}")
            # Try to get more detail from the response if available
            error_detail = str(e)
            if hasattr(e, 'response') and e.response is not None:
                try:
                    error_detail = f"{e.response.status_code} {e.response.reason}: {e.response.text}"
                except Exception:
                    pass # Keep the original error string if response parsing fails
            return {"error": error_detail}
        except Exception as e: # Catch any other unexpected errors
             print(f"Unexpected error during API call: {e}\n{traceback.format_exc()}")
             return {"error": f"An unexpected error occurred during the API call: {str(e)}"}


    def _get_text_from_response(self, response):
        """
        Safely extracts the text content from the Gemini API JSON response.
        Handles potential errors like missing fields or safety blocks.
        """
        try:
            # Check for top-level API errors first
            if "error" in response:
                 # Error already logged in _call_gemini_api, just return it
                 return f"Error from API: {response['error']}"

            # Check for safety feedback / blocking at the candidate level
            candidate = response.get('candidates', [{}])[0]
            finish_reason = candidate.get('finishReason')
            if finish_reason not in [None, 'STOP', 'MAX_TOKENS']: # Allow MAX_TOKENS to proceed, but log it
                safety_ratings = candidate.get('safetyRatings', [])
                print(f"Warning: Content generation stopped unexpectedly. Reason: {finish_reason}. Safety: {safety_ratings}")
                # Append __INTERVIEW_END__ for safety/other stops to ensure frontend navigation
                # Do not append for MAX_TOKENS here, let the natural flow handle it or the analysis catch it.
                if finish_reason != 'MAX_TOKENS':
                    return f"Error: The response was stopped by the API ({finish_reason}). __INTERVIEW_END__"

            if finish_reason == 'MAX_TOKENS':
                 print("Warning: Response potentially cut short due to maximum token limit.")
                 # Let the text extraction proceed, but the response might be incomplete.

            # Extract text content
            content = candidate.get('content', {})
            parts = content.get('parts', [{}])
            text = parts[0].get('text', None)

            if text is None:
                # This case might happen if the response is empty or structured unexpectedly
                print(f"Error parsing response: 'text' field not found or null. Response: {response}")
                return "Error: Could not parse AI response content."

            return text.strip() # Return cleaned text

        except (AttributeError, KeyError, IndexError, TypeError) as e:
            # Catch errors related to unexpected JSON structure
            print(f"Error parsing response structure: {e}. Response: {json.dumps(response, indent=2)}")
            return "Error: Could not parse the structure of the AI's response."
        except Exception as e: # Catch any other unexpected errors during parsing
             print(f"Unexpected error parsing response: {e}\n{traceback.format_exc()}")
             return "Error: An unexpected error occurred while processing the AI's response."


    def start_new_interview(self, job_role, job_skills, user_skills, resume_text=None, question_count=5):
        """
        Initializes the interview by sending the system prompt and getting the first question.
        """
        if not self.chat_model: return "Chat model not configured.", None

        # Validate question_count
        if question_count not in [5, 10, 15]:
            print(f"Manager received invalid question_count {question_count}, using 5.")
            question_count = 5

        # Prepare resume section for the prompt
        resume_section = ""
        has_resume = False
        if resume_text and not resume_text.startswith("["): # Check if valid text was extracted
            has_resume = True
            resume_section = f"""
        **Candidate's Resume Information:**
        (Refer to this for project deep dive and relevant technical questions)
        --- START RESUME ---
        {resume_text}
        --- END RESUME ---
        """
        else:
            resume_section = "**Note:** No resume was provided or readable by the system."

        # Define question distribution based on total count
        if question_count == 5: q_dist = {'general': 1, 'behavioral': 1, 'technical': 2, 'deep_dive_or_tech': 1}
        elif question_count == 10: q_dist = {'general': 2, 'behavioral': 2, 'technical': 4, 'deep_dive_or_tech': 2}
        else: q_dist = {'general': 2, 'behavioral': 3, 'technical': 6, 'deep_dive_or_tech': 4}

        # --- Refined System Prompt ---
        system_prompt = f"""
        **Your Role:** You are 'Gem', an expert technical interviewer...
        **Candidate Info:** Interviewing for **{job_role}**. Requires: **{job_skills}**. Candidate claims: **{user_skills}**.
        {resume_section}
        **Interview Structure (Follow Strictly - Exactly {question_count} Questions Total):**
        Ask exactly {question_count} questions, following these stages:
        1.  **Stage 1: Introduction / General Screening ({q_dist['general']} Qs):** Ask **{q_dist['general']}** general question(s)...
        2.  **Stage 2: Behavioral ({q_dist['behavioral']} Qs):** Ask **{q_dist['behavioral']}** behavioral question(s)...
        3.  **Stage 3: Technical Screen / Coding ({q_dist['technical']} Qs):** Ask **{q_dist['technical']}** technical question(s) related to **{job_role}**/**{job_skills}**...
        4.  **Stage 4: Project Deep Dive / Resume OR Additional Technical ({q_dist['deep_dive_or_tech']} Qs):**
            - **If Resume Available:** Ask **{q_dist['deep_dive_or_tech']}** specific question(s) about the resume...
            - **If No Resume Available:** Ask **{q_dist['deep_dive_or_tech']}** additional technical question(s)...
        **CRITICAL INSTRUCTIONS:**
        - **ACT ONLY AS THE INTERVIEWER (GEM).**
        - Ask exactly **ONE** question per turn.
        - Ask exactly **{question_count}** questions total...
        - After the candidate answers the **{question_count}th** question, give a brief closing statement and **IMMEDIATELY end with: __INTERVIEW_END__**.
        - Keep questions realistic... Do not say "I am a language model."
        Begin now with Stage 1. Ask your first question.
        """
        # --- End Refined Prompt ---

        # Initialize chat history for the API call
        self.history = [
            {'role': 'user', 'parts': [{'text': system_prompt}]},
            {'role': 'model', 'parts': [{'text': f"Understood. I will act as Gem, the interviewer, asking exactly {question_count} questions following the structure, ending with __INTERVIEW_END__."}]},
            # Ask the AI to generate the first actual question
            {'role': 'user', 'parts': [{'text': "Please ask the first question."}]}
        ]

        try:
            print(f"Requesting first of {question_count} questions from API...")
            response_json = self._call_gemini_api(self.chat_model, self.history, is_chat=True)

            # Check for API call errors
            if "error" in response_json:
                print(f"API Error (start_new_interview): {response_json['error']}")
                return f"Error starting interview: {response_json['error']}", None

            # Extract the text, handling potential parsing/blocking issues
            first_question = self._get_text_from_response(response_json)

            # Check if text extraction itself returned an error
            if first_question.startswith("Error:"):
                 print(f"Response Parsing/Blocking Error: {first_question}")
                 return first_question, None # Return error message, history is None

            print(f"Received first question: {first_question[:100]}...")
            # Add AI's first question to history before returning
            self.history.append({'role': 'model', 'parts': [{'text': first_question}]})
            return first_question, self.history

        except Exception as e:
             # Catch any other unexpected errors during the process
             print(f"Unexpected error in start_new_interview: {e}\n{traceback.format_exc()}")
             return f"An unexpected error occurred: {e}", None


    def get_next_question(self, history, user_answer):
        """
        Sends the user's answer and gets the next AI question or end message.
        """
        if not self.chat_model: return "Chat model not configured.", None
        if not history: return "Error: Interview history is missing.", None

        # Add user's answer to the history before sending to API
        history.append({'role': 'user', 'parts': [{'text': user_answer}]})

        print(f"Requesting next question based on answer: {user_answer[:100]}...")
        response_json = self._call_gemini_api(self.chat_model, history, is_chat=True)

        # Check for API call errors
        if "error" in response_json:
            error_message = f"Error communicating with AI: {response_json['error']}"
            print(f"API Error (get_next_question): {response_json['error']}")
            # Add error message to history so frontend knows something happened
            history.append({'role': 'model', 'parts': [{'text': error_message}]})
            # Return error message as the "next question" and the updated history
            return error_message, history

        # Extract the text, handling potential parsing/blocking issues
        next_question = self._get_text_from_response(response_json)

        # Add AI's response (question, end message, or error) to history
        history.append({'role': 'model', 'parts': [{'text': next_question}]})
        print(f"Received next question/response: {next_question[:100]}...")

        return next_question, history # Return AI response and updated history


    def _format_transcript_for_analysis(self, history):
        """
        Formats the chat history into a readable string for the analysis prompt.
        Skips initial system prompts.
        """
        transcript = ""
        # Check if history is valid and long enough to contain conversation
        if not history or not isinstance(history, list) or len(history) <= 2:
            print("Warning: History is too short or invalid for transcript formatting.")
            return "[No conversation recorded]"

        # Iterate through messages, starting after system prompts
        for message in history[2:]:
            role_label = "AI (Gem)" if message.get('role') == 'model' else "Candidate"
            try:
                # Safely access message parts and text
                part_text = message.get('parts', [{}])[0].get('text', '[Message text not found]')
            except (IndexError, AttributeError, TypeError):
                 part_text = '[Error reading message part]'

            # Check for the end signal and stop processing
            if "__INTERVIEW_END__" in part_text:
                part_text = part_text.replace("__INTERVIEW_END__", "").strip()
                if part_text: # Include final message if it exists before the tag
                    transcript += f"{role_label}: {part_text}\n"
                break # Stop after end tag
            transcript += f"{role_label}: {part_text}\n"

        return transcript if transcript else "[No conversation recorded]"


    def get_interview_analysis(self, history, posture_feedback_list):
        """
        Analyzes the full interview transcript and posture feedback for the CANDIDATE.
        Uses a simplified prompt focusing on evaluating provided answers.
        """
        if not self.analysis_model:
            return "Analysis model is not configured."

        print("\n--- Generating Interview Analysis ---")
        transcript = self._format_transcript_for_analysis(history)
        posture_summary = "No posture data recorded for analysis."
        if posture_feedback_list: # Check if list is not empty
            # Ensure items in list are strings
            valid_feedback = [str(item) for item in posture_feedback_list if isinstance(item, str) and item]
            if valid_feedback:
                 posture_summary = "\n".join(f"- (During Answer {i+1}) {feedback}" for i, feedback in enumerate(valid_feedback))

        print("Transcript for Analysis:\n", transcript)
        print("Posture Summary for Analysis:\n", posture_summary)

        # --- Simplified & Direct Analysis Prompt ---
        analysis_prompt = f"""
        You are an expert HR manager... Analyze ONLY the "Candidate" responses...
        Data:
        PART 1: INTERVIEW TRANSCRIPT
        ---
        {transcript}
        ---
        PART 2: POSTURE ANALYSIS
        ---
        {posture_summary}
        ---
        Your Task:
        1. READ the transcript... identify "Candidate" answers.
        2. IF transcript contains NO text for any "Candidate" entries... output the predefined "No Answers Provided" block (Score 0/10...).
        3. OTHERWISE (if Candidate provided ANY text answers):
            - Evaluate the *content* of the answers...
            - Do NOT give 0 score just because answers are short/imperfect...
            - Provide review in EXACT Markdown format:
              ## Overall Score ... ## Detailed Feedback ... ## Modifications ... ## Precautions ...
        IMPORTANT: Start with `## Overall Score`. Focus on Candidate's actual responses.
        """
        # --- End Simplified Prompt ---

        try:
            print("\n3. Sending data to AI for simplified analysis...")
            analysis_contents = [{'role': 'user', 'parts': [{'text': analysis_prompt}]}]
            response_json = self._call_gemini_api(self.analysis_model, analysis_contents, is_chat=False)

            print("\n4. Raw API Response for Analysis:\n", json.dumps(response_json, indent=2))

            # Check for API call errors
            if "error" in response_json:
                print(f"-> Error from API (get_interview_analysis): {response_json['error']}")
                return f"Error during analysis: {response_json['error']}"

            # Extract text, handling parsing/blocking
            analysis_text = self._get_text_from_response(response_json)

            print("\n5. Extracted Analysis Text:\n", analysis_text)
            print("--- Analysis Generation Complete ---\n")

            # Return the analysis text (or error message if extraction failed)
            return analysis_text

        except Exception as e:
            print(f"Unexpected Error during analysis generation: {e}\n{traceback.format_exc()}")
            return f"An unexpected error occurred during analysis: {e}"