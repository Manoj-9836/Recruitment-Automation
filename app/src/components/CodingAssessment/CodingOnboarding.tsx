import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Clock, FileText, ShieldCheck } from "lucide-react";

interface OnboardingProps {
  onComplete: (experience: string) => void;
  jobTitle: string;
}

export function CodingOnboarding({ onComplete, jobTitle }: OnboardingProps) {
  const [step, setStep] = useState(1);
  const [experience, setExperience] = useState("");
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [agreedIntegrity, setAgreedIntegrity] = useState(false);

  const canContinue = 
    (step === 1) || 
    (step === 2) || 
    (step === 3 && experience && agreedTerms && agreedIntegrity);

  const handleContinue = () => {
    if (step < 3) {
      setStep(step + 1);
    } else {
      onComplete(experience);
    }
  };

  return (
    <div className="assessment-onboarding flex h-screen w-full overflow-hidden bg-white font-sans text-slate-900">
      {/* Left Sidebar */}
      <div className="flex w-1/3 flex-col border-r border-slate-100 p-12">
        <div className="mb-12 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-slate-900 text-white shadow-lg">
            <ShieldCheck className="size-6" />
          </div>
          <span className="text-xl font-black tracking-tight">HireFlow</span>
        </div>

        <div className="flex-1">
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-slate-900">
            Welcome to <br />
            <span className="text-indigo-600">{jobTitle}</span> <br />
            Certification Test
          </h1>
          
          <div className="mt-12 space-y-8">
            <div className="flex items-start gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-500">
                <Clock className="size-5" />
              </div>
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-slate-400">Duration</p>
                <p className="text-lg font-bold text-slate-800">75 Minutes</p>
              </div>
            </div>
            
            <div className="flex items-start gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-500">
                <FileText className="size-5" />
              </div>
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-slate-400">Questions</p>
                <p className="text-lg font-bold text-slate-800">3 Specialized Rounds</p>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-slate-50 p-6">
          <p className="text-sm font-medium leading-relaxed text-slate-500">
            Ensure you have a stable internet connection and are in a quiet environment. 
            The proctoring system is active.
          </p>
        </div>
      </div>

      {/* Right Content */}
      <div className="relative flex flex-1 flex-col bg-slate-50 overflow-hidden">
        <div className="flex-1 overflow-y-auto p-16 pb-32">
          {/* Step Indicators */}
          <div className="mb-12 flex items-center gap-3">
             {[1, 2, 3].map((s) => (
                <div 
                  key={s} 
                  className={`h-1.5 w-12 rounded-full transition-all duration-500 ${
                    s <= step ? "bg-indigo-600" : "bg-slate-200"
                  }`}
                />
             ))}
             <span className="ml-4 text-xs font-bold uppercase tracking-widest text-slate-400">
                Step {step} of 3
             </span>
          </div>

          {step === 1 && (
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
              <h2 className="mb-6 text-2xl font-black text-slate-900">General Instructions</h2>
              <div className="space-y-6">
                 {[
                   "All tests are proctored. Your camera, microphone, and screen will be monitored.",
                   "Do not switch tabs or exit fullscreen mode. This will trigger an automatic disqualification.",
                   "You have a total of 75 minutes to complete all sections. Plan your time accordingly.",
                   "For coding questions, you can choose from multiple languages (Python, Java, C++, JS).",
                   "Your progress is saved automatically. In case of disconnection, re-login immediately."
                 ].map((text, i) => (
                   <div key={i} className="flex gap-4">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-indigo-700">
                        {i + 1}
                      </span>
                      <p className="text-md leading-relaxed text-slate-600">{text}</p>
                   </div>
                 ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
              <h2 className="mb-6 text-2xl font-black text-slate-900">Assessment Structure</h2>
              <Card className="overflow-hidden border-none shadow-sm ring-1 ring-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-white text-xs font-bold uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-6 py-4">Serial</th>
                      <th className="px-6 py-4">Section Name</th>
                      <th className="px-6 py-4">Questions</th>
                      <th className="px-6 py-4">Round Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {[
                      { name: "Problem Solving Coding", count: 1, type: "Data Structures & Logic" },
                      { name: "Database (Backend)", count: 1, type: "SQL & Schema Design" },
                      { name: "Frontend Coding", count: 1, type: "UI & Component Logic" }
                    ].map((section, i) => (
                      <tr key={i} className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 font-bold text-slate-400">{i + 1}</td>
                        <td className="px-6 py-4 font-bold text-slate-800">{section.name}</td>
                        <td className="px-6 py-4 text-slate-500">{section.count} Question</td>
                        <td className="px-6 py-4">
                           <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-600">
                              {section.type}
                           </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {step === 3 && (
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
              <h2 className="mb-2 text-2xl font-black text-slate-900">Final Confirmation</h2>
              <p className="mb-8 text-slate-500">Please provide your details and agree to the terms to begin.</p>
              
              <div className="space-y-8">
                <div>
                  <label className="mb-3 block text-sm font-bold uppercase tracking-wider text-slate-400 italic">Work Experience Level</label>
                  <select
                    value={experience}
                    onChange={(e) => setExperience(e.target.value)}
                    className="w-full max-w-md border-slate-200 bg-white py-3 px-3 text-lg shadow-sm rounded"
                  >
                    <option value="">Select your current level...</option>
                    <option value="fresh_grad">Fresher / Recent Graduate</option>
                    <option value="junior">Junior (1-2 years)</option>
                    <option value="mid">Mid-level (3-5 years)</option>
                    <option value="senior">Senior (6+ years)</option>
                  </select>
                </div>

                <div className="space-y-4">
                   <div className="flex items-start space-x-3 rounded-lg border border-transparent bg-white p-5 transition-all hover:border-indigo-100 hover:shadow-md">
                     <Checkbox 
                        id="terms" 
                        checked={agreedTerms}
                        onCheckedChange={(val) => setAgreedTerms(!!val)}
                        className="mt-1 border-slate-300 data-[state=checked]:bg-indigo-600" 
                     />
                     <label htmlFor="terms" className="text-sm font-medium leading-relaxed text-slate-600 cursor-pointer">
                       I agree to the test platform's terms of service and privacy policy. 
                       I understand that my session will be recorded for technical evaluation.
                     </label>
                   </div>
                   
                   <div className="flex items-start space-x-3 rounded-lg border border-transparent bg-white p-5 transition-all hover:border-indigo-100 hover:shadow-md">
                     <Checkbox 
                        id="integrity" 
                        checked={agreedIntegrity}
                        onCheckedChange={(val) => setAgreedIntegrity(!!val)}
                        className="mt-1 border-slate-300 data-[state=checked]:bg-indigo-600" 
                     />
                     <label htmlFor="integrity" className="text-sm font-medium leading-relaxed text-slate-600 cursor-pointer">
                       I declare that I will complete this assessment independently without any 
                       external help or generative AI tools. 
                     </label>
                   </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="absolute bottom-0 left-0 right-0 border-t border-slate-200 bg-white/80 p-8 flex justify-center backdrop-blur-md">
          <button
            disabled={!canContinue}
            onClick={handleContinue}
            className="w-full max-w-md bg-emerald-600 py-8 text-xl font-black text-white shadow-xl shadow-emerald-600/20 hover:bg-emerald-700 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:bg-slate-200 disabled:shadow-none rounded"
          >
            {step === 3 ? "Agree & Start Test" : "Continue to Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
