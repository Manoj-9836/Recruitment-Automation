import React, { useState } from 'react';
import './InterviewSetupForm.css'; // Make sure this CSS file is created/updated

function InterviewSetupForm({ onSetupComplete }) {
  const [jobRole, setJobRole] = useState('');
  const [jobSkills, setJobSkills] = useState('');
  const [userSkills, setUserSkills] = useState('');
  const [resumeFile, setResumeFile] = useState(null);
  // --- ADDED STATE for question count ---
  const [questionCount, setQuestionCount] = useState(5); // Default to 5 questions
  // --- END ADDED STATE ---
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleFileChange = (e) => {
    setResumeFile(e.target.files ? e.target.files[0] : null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!jobRole.trim()) { setError('Job role is required.'); return; }
    setIsLoading(true);

    try {
      let response;
      // --- INCLUDE questionCount in data sent ---
      const commonData = {
        jobRole,
        jobSkills,
        userSkills,
        questionCount // Add selected question count
      };
      // --- END INCLUDE ---

      if (resumeFile) {
        const formData = new FormData();
        // Append common data and file
        Object.keys(commonData).forEach(key => formData.append(key, commonData[key]));
        formData.append('resume', resumeFile);

        response = await fetch('http://localhost:5000/api/start-interview-with-resume', {
          method: 'POST', body: formData,
        });
      } else {
        response = await fetch('http://localhost:5000/api/start-interview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(commonData), // Send commonData as JSON
        });
      }

      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || 'Failed to start interview.');
      onSetupComplete(data);

    } catch (err) {
      console.error("Setup Form Error:", err);
      setError(err.message || "An unexpected error occurred.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="setup-form-container">
      <h2>AI Interview Setup</h2>
      <p className="form-description">Enter details and select interview length.</p>

      <form onSubmit={handleSubmit} className="setup-form">
        {/* Job Role, Job Skills, User Skills inputs */}
        <div className="input-group">
          <label htmlFor="jobRole">Job Role <span style={{ color: 'red' }}>*</span></label>
          <input type="text" id="jobRole" value={jobRole} onChange={(e) => setJobRole(e.target.value)} required placeholder="e.g., React Developer"/>
        </div>
        <div className="input-group">
          <label htmlFor="jobSkills">Required Job Skills</label>
          <input type="text" id="jobSkills" value={jobSkills} onChange={(e) => setJobSkills(e.target.value)} placeholder="e.g., React, Node.js, REST APIs"/>
        </div>
        <div className="input-group">
          <label htmlFor="userSkills">Your Skills</label>
          <input type="text" id="userSkills" value={userSkills} onChange={(e) => setUserSkills(e.target.value)} placeholder="e.g., JavaScript, Python, MongoDB"/>
        </div>

        {/* Resume Upload */}
        <div className="input-group">
          <label htmlFor="resume">Upload Resume (Optional)</label>
          <input type="file" id="resume" accept=".pdf,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={handleFileChange} className="file-input"/>
          {resumeFile && <p className="file-name-display">Selected: {resumeFile.name}</p>}
        </div>

        {/* --- ADDED DURATION/QUESTION COUNT SELECTOR --- */}
        <div className="input-group duration-group">
          <label>Interview Length (Approx. Questions)</label>
          <div className="duration-options">
            {[5, 10, 15].map((count) => (
              <label key={count} className="duration-option">
                <input
                  type="radio"
                  name="questionCount"
                  value={count}
                  checked={questionCount === count}
                  onChange={() => setQuestionCount(count)} // Update state on change
                />
                 {count} Qs (~{count} min) {/* Display option */}
              </label>
            ))}
          </div>
        </div>
        {/* --- END ADDED SELECTOR --- */}

        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Starting...' : 'Start Interview'}
        </button>

        {error && <p className="error-message">Error: {error}</p>}
      </form>
    </div>
  );
}


export default InterviewSetupForm;