import React, { useState, useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import InterviewSetupForm from './components/InterviewSetupForm';
import InterviewPage from './components/InterviewPage';
import InterviewResults from './components/InterviewResults';
import './App.css';

function App() {
  const [interviewData, setInterviewData] = useState(null);
  const location = useLocation();

  const handleSetupComplete = (data) => {
    console.log("APP: Interview started, setting interviewData:", data);
    setInterviewData(data);
  };

  // Effect to reset the interview state when navigating back to '/'
  useEffect(() => {
    console.log(`APP useEffect: Current path is "${location.pathname}". Interview data is ${interviewData ? 'NOT null' : 'null'}.`);

    if (location.pathname === '/' && interviewData !== null) {
      console.log("APP useEffect: Path is '/', interview active. Resetting state.");
      setInterviewData(null); // Resetting state forces SetupForm to render
    }
    // --- THIS IS THE FIX ---
    // Remove 'interviewData' from the dependency array.
    // Now, this effect ONLY runs when the URL path changes.
  }, [location.pathname]);
    // --- END OF FIX ---

  return (
    <div className="App min-h-screen bg-gray-100">
      <header className="bg-white shadow p-4">
        <h1 className="text-xl md:text-2xl font-bold text-center text-gray-800">
          AI Interview Practice System
        </h1>
      </header>
      <main className="container mx-auto p-4">
        <Routes>
          <Route
            path="/"
            element={
              !interviewData ? (
                <InterviewSetupForm onSetupComplete={handleSetupComplete} />
              ) : (
                <InterviewPage data={interviewData} />
              )
            }
          />
          <Route path="/results" element={<InterviewResults />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;