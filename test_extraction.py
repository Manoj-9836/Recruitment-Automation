from ai.pipelines.text_extraction import has_meaningful_resume_text
from ai.models.recruitment import CandidateApplicationPayload
from ai.pipelines.application_evaluation import evaluate_candidate_application

# Test with a comprehensive sample resume
sample_resume = """
John Doe - Senior Backend Engineer
john.doe@email.com | (555) 123-4567
linkedin.com/in/johndoe | github.com/johndoe | portfolio.johndev.com

PROFESSIONAL SUMMARY
Experienced backend engineer with 5+ years building scalable web applications using Python, FastAPI, and PostgreSQL.
Specialized in cloud infrastructure, microservices, and CI/CD automation. Strong track record delivering high-performance
systems serving millions of requests. AWS certified professional.

EXPERIENCE
Senior Backend Engineer | TechCorp (2021-Present)
- Designed and implemented REST API platform using FastAPI and PostgreSQL, handling 50k+ concurrent users
- Built real-time data pipeline using Docker, Kubernetes, and AWS Lambda processing 1TB+ data daily
- Led migration of monolithic system to microservices architecture, reducing response time by 60%
- Implemented GitHub Actions CI/CD pipelines reducing deployment time from 2 hours to 15 minutes

Backend Engineer | StartupXYZ (2019-2021)
- Developed multiple Node.js Express APIs serving 500k+ daily active users
- Created React dashboard with TypeScript for real-time monitoring and analytics
- Implemented MongoDB data layer and Redis caching for performance optimization
- Deployed applications on Azure cloud platform using Docker containers

PROJECTS
Project 1: Built high-performance search engine using Python FastAPI and PostgreSQL, integrated with Elasticsearch for full-text search.
Project 2: Developed distributed task queue system using Python, Celery, and Redis handling 100k+ jobs per day.
Project 3: Engineered real-time notification service using Node.js, WebSockets, and RabbitMQ for millions of users.
Project 4: Designed cloud infrastructure on AWS using Terraform and Kubernetes for auto-scaling containerized applications.

SKILLS
Languages: Python, JavaScript, TypeScript, Java, SQL
Databases: PostgreSQL, MySQL, MongoDB, Redis
Frontend: React, HTML, CSS, Tailwind CSS
Backend: FastAPI, Express, Django, Spring Boot
Cloud & DevOps: AWS, Azure, Docker, Kubernetes, CI/CD, GitHub Actions, Terraform
Tools: Git, REST APIs, GraphQL, Docker Compose

EDUCATION
Bachelor of Science in Computer Science
State University, 2019

CERTIFICATIONS
AWS Certified Solutions Architect Associate
"""

print("=" * 80)
print("EXTRACTION TEST")
print("=" * 80)

# Check if text is meaningful
is_meaningful = has_meaningful_resume_text(sample_resume)
print(f"\n1. Text Quality Check: {'PASS' if is_meaningful else 'FAIL'}")
print(f"   Resume length: {len(sample_resume)} characters")

# Create payload
payload = CandidateApplicationPayload(
    job_title="Backend Engineer",
    required_ats=80,
    jd_text="FastAPI Python PostgreSQL Docker Kubernetes AWS Node.js Express",
    candidate_name="John Doe",
    email="john.doe@email.com",
    resume_text=sample_resume,
    professional_summary="Experienced backend engineer with 5+ years building scalable web applications",
    total_experience="5 years",
    education="Bachelor of Science in Computer Science",
    current_company="TechCorp"
)

# Evaluate
result = evaluate_candidate_application(payload)

print(f"\n2. ATS Score: {result.ats_score}")
print(f"\n3. Suitability: {result.suitability}")
print(f"\n4. Skills Extracted ({len(result.extracted_skills)} total):")
for i, skill in enumerate(result.extracted_skills[:20], 1):
    print(f"   {i}. {skill}")

print(f"\n5. Projects Found ({len(result.projects)} total):")
for i, project in enumerate(result.projects, 1):
    print(f"\n   Project {i}:")
    print(f"   - Name: {project.name}")
    print(f"   - Tech Stack: {', '.join(project.techStack)}")
    print(f"   - Impact: {project.impact[:80]}...")
    if project.link:
        print(f"   - Link: {project.link}")

print(f"\n6. URLs Found:")
print(f"   - LinkedIn: {result.linkedin_url}")
print(f"   - GitHub: {result.github_url}")
print(f"   - Portfolio: {result.portfolio_url}")
print(f"   - Other Projects: {result.project_urls}")

print(f"\n7. Summaries:")
print(f"   - Professional: {result.professional_summary}")
print(f"   - Experience: {result.experience_summary}")

print("\n" + "=" * 80)
print("TEST COMPLETE")
print("=" * 80)
