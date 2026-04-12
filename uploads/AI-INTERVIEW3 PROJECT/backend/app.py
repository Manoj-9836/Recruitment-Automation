import os
import traceback # For better error logging
import time # For unique filenames
from flask import Flask, request, jsonify
from flask_cors import CORS
from werkzeug.utils import secure_filename # For safe filenames
import PyPDF2 # For PDF parsing
import docx # For DOCX parsing

# --- Import local modules ---
from interview_manager import InterviewManager
try:
    # Attempt to import the video analyzer
    from video_analyzer import analyze_posture_in_video
except ImportError:
    # If it fails, print a warning and define a placeholder function
    print("WARNING: video_analyzer.py not found or has errors. Posture analysis will be skipped.")
    def analyze_posture_in_video(filepath):
        print(f"Skipping posture analysis for {filepath} (module not loaded).")
        return "Posture analysis module not available."

# --- Flask App Configuration ---
app = Flask(__name__)
# Allow requests from your frontend's origin
CORS(app, resources={r"/api/*": {"origins": "http://localhost:5173"}})
# Define the folder for uploads (resumes, videos)
UPLOAD_FOLDER = os.path.join(app.root_path, 'uploads')
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
# Create the uploads folder if it doesn't exist
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# --- Initialize Manager ---
manager = InterviewManager() # Creates one instance of your AI logic handler

# --- In-Memory Session Storage ---
# Stores transcript history, analysis results etc., temporarily.
# Data is lost if the server restarts.
interview_sessions = {}

# --- Helper Function: Resume Text Extraction ---
def extract_text_from_resume(filepath):
    """Extracts text content from PDF or DOCX files."""
    text = ""
    try:
        # Check file extension to use the correct library
        if filepath.lower().endswith('.pdf'):
            with open(filepath, 'rb') as f:
                reader = PyPDF2.PdfReader(f)
                # Check if PDF is encrypted
                if reader.is_encrypted:
                    print(f"Warning: PDF file {filepath} is encrypted. Cannot extract text.")
                    return "[Cannot read encrypted PDF]"
                # Extract text from each page
                for page in reader.pages:
                    page_text = page.extract_text()
                    if page_text: # Add text only if extraction was successful
                        text += page_text + "\n"
        elif filepath.lower().endswith('.docx'):
            doc = docx.Document(filepath)
            for para in doc.paragraphs:
                text += para.text + "\n"
        # Basic .doc support using python-docx (might fail on complex files)
        elif filepath.lower().endswith('.doc'):
             print("Warning: Basic .doc parsing. Complex formatting might be lost.")
             try:
                 doc = docx.Document(filepath)
                 for para in doc.paragraphs: text += para.text + "\n"
             except Exception as doc_err:
                 print(f"Could not parse .doc file with python-docx: {doc_err}")
                 text = "[Could not parse .doc file]"
        else:
            print(f"Unsupported resume file type: {filepath}")
            return "[Unsupported resume file type]"

        # Cleanup whitespace and limit length
        text = '\n'.join(line.strip() for line in text.splitlines() if line.strip())
        print(f"Extracted ~{len(text)} characters from resume: {os.path.basename(filepath)}")
        max_len = 5000 # Limit resume text sent to AI
        if len(text) > max_len:
            print(f"Warning: Truncating long resume text ({len(text)} chars) to {max_len}.")
            text = text[:max_len] + "\n[... RESUME TRUNCATED ...]"
        # Return extracted text or a placeholder if empty
        return text if text else "[Could not extract text from resume]"
    except Exception as e:
        print(f"Error extracting text from {filepath}: {e}\n{traceback.format_exc()}")
        return f"[Error reading resume file: {e}]"
# --- End Helper Function ---


# --- API Routes ---

@app.route('/api/test', methods=['GET'])
def test_route():
    """Simple route to check if the backend is running."""
    return jsonify({"message": "AI Interview Backend is running!"})

@app.route('/api/start-interview', methods=['POST'])
def start_interview():
    """Starts an interview session WITHOUT a resume file."""
    try:
        data = request.json
        job_role = data.get('jobRole')
        job_skills = data.get('jobSkills')
        user_skills = data.get('userSkills')
        question_count = data.get('questionCount', 5) # Default to 5

        # Validate question count
        try:
            question_count = int(question_count)
            if question_count not in [5, 10, 15]: question_count = 5
        except (ValueError, TypeError): question_count = 5

        if not job_role: return jsonify({"error": "Job role is required"}), 400

        print(f"Starting interview ({question_count} questions, no resume) for role: {job_role}")
        # Call manager, explicitly passing None for resume_text
        first_question, history = manager.start_new_interview(
            job_role, job_skills, user_skills, None, question_count
        )

        if history is None: return jsonify({"error": first_question}), 500 # Handle manager errors

        session_id = "user1" # Hardcoded session ID
        interview_sessions[session_id] = history # Store chat history

        # Clear any old analysis/posture data for this session
        if f"{session_id}_analysis" in interview_sessions: del interview_sessions[f"{session_id}_analysis"]
        if f"{session_id}_posture_analysis" in interview_sessions: del interview_sessions[f"{session_id}_posture_analysis"]
        print(f"Session data initialized for {session_id}")

        return jsonify({"sessionId": session_id, "question": first_question})

    except Exception as e:
        print(f"Error in /api/start-interview: {e}\n{traceback.format_exc()}")
        return jsonify({"error": f"An internal server error occurred: {str(e)}"}), 500


@app.route('/api/start-interview-with-resume', methods=['POST'])
def start_interview_with_resume():
    """Starts an interview session WITH a resume file."""
    try:
        # Get data from form fields
        job_role = request.form.get('jobRole')
        job_skills = request.form.get('jobSkills')
        user_skills = request.form.get('userSkills')
        question_count = request.form.get('questionCount', 5) # Default to 5

        # Validate question count
        try:
            question_count = int(question_count)
            if question_count not in [5, 10, 15]: question_count = 5
        except (ValueError, TypeError): question_count = 5

        if not job_role: return jsonify({"error": "Job role is required"}), 400

        resume_text = "[No resume provided or error reading file]" # Default
        # Process uploaded resume file
        if 'resume' in request.files:
            file = request.files['resume']
            if file and file.filename != '':
                # Securely save the file with a unique name
                filename = secure_filename(file.filename)
                unique_filename = f"{int(time.time())}_{filename}"
                filepath = os.path.join(app.config['UPLOAD_FOLDER'], unique_filename)
                try:
                    file.save(filepath)
                    print(f"Resume file saved: {filepath}")
                    # Extract text content
                    resume_text = extract_text_from_resume(filepath)
                    # Optional: Delete file after processing if no longer needed
                    # os.remove(filepath)
                except Exception as save_err:
                     print(f"Error saving or parsing resume file: {save_err}")
                     resume_text = "[Error processing resume file]"
            else: resume_text = "[No resume file selected]"
        else: resume_text = "[No resume file found in request]"

        print(f"Starting interview ({question_count} questions, with resume) for role: {job_role}")
        # Call manager, passing the extracted resume text
        first_question, history = manager.start_new_interview(
            job_role, job_skills, user_skills, resume_text, question_count
        )

        if history is None: return jsonify({"error": first_question}), 500 # Handle manager errors

        session_id = "user1" # Hardcoded session ID
        interview_sessions[session_id] = history # Store chat history

        # Clear any old analysis/posture data
        if f"{session_id}_analysis" in interview_sessions: del interview_sessions[f"{session_id}_analysis"]
        if f"{session_id}_posture_analysis" in interview_sessions: del interview_sessions[f"{session_id}_posture_analysis"]
        print(f"Session data initialized for {session_id} (with resume)")

        return jsonify({"sessionId": session_id, "question": first_question})

    except Exception as e:
        print(f"Error in /api/start-interview-with-resume: {e}\n{traceback.format_exc()}")
        return jsonify({"error": f"An internal server error occurred: {str(e)}"}), 500


@app.route('/api/next-question', methods=['POST'])
def next_question():
    """Gets the next AI question based on the user's previous answer."""
    try:
        data = request.json
        session_id = data.get('sessionId')
        user_answer = data.get('answer')

        if not session_id or session_id not in interview_sessions:
            return jsonify({"error": "Invalid session ID"}), 400
        if not user_answer:
            # Allow submitting even if speech-to-text failed, manager handles empty answers
            user_answer = "[User provided no answer or speech recognition failed]"
            print(f"Warning: No text answer received for session {session_id}, proceeding.")
            # return jsonify({"error": "No answer provided"}), 400 # Old behaviour

        current_history = interview_sessions.get(session_id)
        if not current_history:
             return jsonify({"error": "Session history not found"}), 404

        print(f"Getting next question for {session_id}.")
        next_question, updated_history = manager.get_next_question(
            current_history, user_answer
        )

        if updated_history is None: # Handle manager errors (e.g., API call failed)
            print(f"Error getting next question: {next_question}")
            # Even if manager had error, send it back to frontend
            return jsonify({"sessionId": session_id, "question": next_question}), 500

        # Update the stored history
        interview_sessions[session_id] = updated_history

        return jsonify({"sessionId": session_id, "question": next_question})

    except Exception as e:
        print(f"Error in /api/next-question: {e}\n{traceback.format_exc()}")
        return jsonify({"error": f"An internal server error occurred: {str(e)}"}), 500


@app.route('/api/upload-analysis', methods=['POST'])
def upload_analysis_video():
    """Receives recorded video, saves it, triggers posture analysis."""
    if 'video' not in request.files: return jsonify({"error": "No video file part"}), 400

    file = request.files['video']
    session_id = request.form.get('sessionId', 'user1') # Default to user1 if not provided

    if not file or file.filename == '': return jsonify({"error": "No selected file"}), 400

    upload_path = app.config['UPLOAD_FOLDER']
    try:
        # Create a unique filename for the video
        existing_files = [f for f in os.listdir(upload_path) if f.startswith(f"{session_id}_answer_")]
        count = len(existing_files)
        filename = f"{session_id}_answer_{count + 1}.webm"
        filepath = os.path.join(upload_path, filename)

        file.save(filepath)
        print(f"Video file saved: {filepath}")

        # --- Trigger Posture Analysis ---
        print(f"Starting posture analysis for {filename}...")
        posture_feedback = analyze_posture_in_video(filepath) # Call function
        print(f"Posture analysis result: {posture_feedback}")

        # --- Save Feedback to Session ---
        posture_key = f"{session_id}_posture_analysis"
        if posture_key not in interview_sessions:
            interview_sessions[posture_key] = []
        interview_sessions[posture_key].append(posture_feedback)
        print(f"Posture feedback saved for {session_id} (Total: {len(interview_sessions[posture_key])})")

        return jsonify({
            "message": "File uploaded and analyzed",
            "filename": filename,
            "posture_feedback": posture_feedback
        }), 200

    except Exception as e:
        print(f"Error during video save/analysis: {e}\n{traceback.format_exc()}")
        return jsonify({"error": f"Error processing video: {str(e)}"}), 500


@app.route('/api/get-analysis', methods=['GET'])
def get_analysis_data():
    """Generates (or retrieves cached) final analysis."""
    try:
        session_id = request.args.get('sessionId', 'user1')
        analysis_key = f"{session_id}_analysis"
        history_key = session_id
        posture_key = f"{session_id}_posture_analysis"

        # 1. Return cached analysis if available
        if analysis_key in interview_sessions:
            print(f"Returning cached analysis for {session_id}")
            return jsonify({"analysis": interview_sessions[analysis_key]})

        # 2. Check if interview history exists to perform analysis
        if history_key not in interview_sessions:
            print(f"Error: No history found for session {session_id} to analyze.")
            return jsonify({"error": "No interview session found to analyze"}), 404

        # 3. Get history and posture data
        history = interview_sessions[history_key]
        posture_data = interview_sessions.get(posture_key, []) # Default to empty list

        # 4. Generate analysis via manager
        print(f"Generating new analysis for {session_id} with {len(posture_data)} posture reports...")
        analysis_text = manager.get_interview_analysis(history, posture_data)

        # 5. Cache the analysis result
        interview_sessions[analysis_key] = analysis_text
        print(f"Analysis generated and cached for {session_id}")

        return jsonify({"analysis": analysis_text})

    except Exception as e:
        print(f"Error in /api/get-analysis: {e}\n{traceback.format_exc()}")
        return jsonify({"error": f"An internal server error occurred: {str(e)}"}), 500


# --- Run the Flask App ---
if __name__ == '__main__':
    # Runs the server on localhost, port 5000, with debugging enabled
    # Use host='0.0.0.0' to make it accessible on your local network
    app.run(host='0.0.0.0', port=5000, debug=True)