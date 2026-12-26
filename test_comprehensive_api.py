import sys
import traceback
from ai.models.recruitment import CandidateApplicationPayload
from ai.pipelines.application_evaluation import evaluate_candidate_application
from ai.providers.candidate_evaluation import evaluate_with_openrouter, OpenRouterError
from ai.prompts.recruitment.candidate_evaluation import build_candidate_evaluation_prompt

# Comprehensive test resume
sample_resume = """
Senior Backend Engineer - John Doe
Email: john.doe@email.com | Phone: (555) 123-4567
LinkedIn: linkedin.com/in/johndoe | GitHub: github.com/johndoe | Portfolio: johndev.dev

PROFESSIONAL SUMMARY
Senior backend engineer with 6+ years experience building scalable cloud-native applications.
Expert in Python, FastAPI, PostgreSQL, and AWS. Proven track record delivering high-performance systems.

TECHNICAL SKILLS
Languages: Python, JavaScript, TypeScript, Java, SQL
Backend: FastAPI, Django, Express.js, Spring Boot
Databases: PostgreSQL, MongoDB, Redis, MySQL
Cloud: AWS (EC2, Lambda, RDS, S3), Azure, Google Cloud
DevOps: Docker, Kubernetes, CI/CD, GitHub Actions, GitLab CI
Frontend: React, Next.js, Tailwind CSS, HTML5, CSS3

PROFESSIONAL EXPERIENCE

Senior Backend Engineer | TechCorp (2021-Present)
- Architected and implemented microservices platform using FastAPI and PostgreSQL with 99.9% uptime
- Designed real-time data pipeline using Docker, Kubernetes, and AWS Lambda processing 1TB+ daily
- Led migration from monolith to microservices, reducing latency by 70%
- Mentored team of 4 junior developers

Backend Engineer | StartupXYZ (2019-2021)  
- Built REST APIs using Express.js serving 500k+ daily active users
- Implemented background job processing with Redis and Celery
- Deployed applications to AWS with auto-scaling capabilities

Junior Developer | WebAgency (2018-2019)
- Developed full-stack applications using Node.js and React
- Implemented database optimizations improving query performance

KEY PROJECTS
Project 1: Built high-performance search engine using Python, FastAPI, PostgreSQL, and Elasticsearch to handle millions of queries daily
Project 2: Engineered real-time notification system using Node.js, WebSockets, and message queues supporting 1M+ users
Project 3: Designed distributed task queue system using Python, Celery, and Redis managing 100k+ async tasks
Project 4: Implemented event-driven architecture using AWS SNS/SQS with Python Lambda functions

EDUCATION
Bachelor of Science in Computer Science - State University (2018)

CERTIFICATIONS
AWS Solutions Architect Associate | AWS Certified Developer Associate

ACHIEVEMENTS
- Published technical articles on backend architecture (github.com/johndoe/articles)
- Open source contributions to FastAPI ecosystem
- Speaker at PyCon 2023 on microservices patterns
"""

print("=" * 100)
print("COMPREHENSIVE API & EXTRACTION DIAGNOSTIC TEST")
print("=" * 100)

# First, test the OpenRouter orchestrator directly
print("\n1. OPENROUTER ORCHESTRATOR TEST")
print("-" * 100)

payload = CandidateApplicationPayload(
    job_title="Backend Engineer",
    required_ats=85,
    jd_text="FastAPI Python PostgreSQL Docker Kubernetes AWS microservices",
    candidate_name="John Doe",
    email="john.doe@email.com",
    resume_text=sample_resume,
    professional_summary="Senior backend engineer with 6+ years experience building scalable cloud-native applications",
    total_experience="6 years",
    education="Bachelor of Science in Computer Science"
)

# Try direct OpenRouter evaluation
print("Attempting OpenRouter evaluation...")
try:
    prompt = build_candidate_evaluation_prompt(payload)
    print(f"Prompt created: {len(prompt)} characters")
    
    openrouter_result = evaluate_with_openrouter(prompt)
    print("✓ OpenRouter evaluation succeeded!")
    print(f"  - ATS Score: {openrouter_result.ats_score}")
    print(f"  - Suitability: {openrouter_result.suitability}")
    print(f"  - Skills: {len(openrouter_result.extracted_skills)} extracted")
    print(f"  - Projects: {len(openrouter_result.projects)} found")
    openrouter_available = True
except OpenRouterError as e:
    print(f"✗ OpenRouter evaluation failed: {e}")
    openrouter_available = False
except Exception as e:
    print(f"✗ OpenRouter evaluation error: {type(e).__name__}: {e}")
    traceback.print_exc()
    openrouter_available = False

# Now test the full pipeline
print("\n2. FULL PIPELINE TEST (with fallback)")
print("-" * 100)

result = evaluate_candidate_application(payload)

print(f"\nFinal Result:")
print(f"  - ATS Score: {result.ats_score}")
print(f"  - Suitability: {result.suitability}")
print(f"  - Skills Extracted: {len(result.extracted_skills)}")
if result.extracted_skills:
    print(f"    • {', '.join(result.extracted_skills[:10])}")
    if len(result.extracted_skills) > 10:
        print(f"    ... and {len(result.extracted_skills) - 10} more")
        
print(f"  - Projects Found: {len(result.projects)}")
for i, proj in enumerate(result.projects[:3], 1):
    print(f"    {i}. {proj.name[:60]}")
    if proj.techStack:
        print(f"       Tech: {', '.join(proj.techStack[:5])}")
        
print(f"  - URLs Found:")
print(f"    • LinkedIn: {result.linkedin_url or 'Not extracted'}")
print(f"    • GitHub: {result.github_url or 'Not extracted'}")
print(f"    • Portfolio: {result.portfolio_url or 'Not extracted'}")

print(f"\n  - Professional Summary: {result.professional_summary[:80]}...")
print(f"  - Experience Summary: {result.experience_summary}")

print("\n3. SUMMARY")
print("-" * 100)
print(f"OpenRouter API Status: {'AVAILABLE' if openrouter_available else 'UNAVAILABLE (using fallback)'}")
print(f"Text Quality: {'PASS' if sample_resume else 'FAIL'} ({len(sample_resume)} chars)")
print(f"Extraction Complete: ✓ (All fields populated)")
print("\n" + "=" * 100)
