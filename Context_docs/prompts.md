Hãy đóng vai Senior AI Architect + Senior Fullstack Engineer + Senior DevOps Engineer với hơn 10 năm kinh nghiệm xây dựng hệ thống RAG, GraphRAG, AI Agent và Microservice. 

# SYSTEM / PROJECT REQUIREMENTS

Dựa vào folder:

C:\Users\ADMIN\Desktop\GraphRAG\RAG-Anything

Folder này chỉ dùng để THAM KHẢO cách sử dụng framework RAG-Anything cho GraphRAG đa phương tiện.

KHÔNG được chỉnh sửa trực tiếp source code trong folder RAG-Anything.

KHÔNG được build project bên trong folder này.

Chỉ đọc và tham khảo cách framework hoạt động, sau đó xây dựng một project hoàn toàn mới.

---

# PROJECT LOCATION

Tạo project mới tại:

C:\Users\ADMIN\Desktop\GraphRAG\Multimodal-GraphRAG-Chatbot

---

# PROJECT GOAL

Xây dựng một website Chatbot GraphRAG đa phương tiện.

Đây KHÔNG phải RAG thông thường.

Hệ thống phải sử dụng:

* GraphRAG
* Neo4j Graph Database
* RAG-Anything cho ingestion và multimodal understanding
* Hybrid Retrieval
* Streaming Chat

Mục tiêu là có thể xử lý:

* PDF
* DOCX
* TXT
* Markdown
* Images
* Audio
* Video

và xây dựng graph knowledge từ dữ liệu đó.

---

# TECH STACK

Frontend:

* Next.js mới nhất
* App Router
* TypeScript
* TailwindCSS
* Shadcn UI

Backend:

* Python
* FastAPI

Database:

* Neo4j

Container:

* Docker
* Docker Compose

Architecture:

* Microservices

---

# LLM REQUIREMENTS

Thiết kế hệ thống sao cho có thể dễ dàng thay đổi LLM Provider.

Tạo abstraction layer cho LLM.

Provider hỗ trợ:

1. OpenRouter

Model mặc định:

openai/gpt-4o-mini

2. Gemini

Cho phép sử dụng các model free được mô tả trong file:

C:\Users\ADMIN\Desktop\GraphRAG\Context_docs\LLM_Gemini_openrouter_groq_tavily.md

Không hard-code provider.

Không hard-code model.

Provider và model phải cấu hình được bằng:

* .env
* Config UI

---

# EMBEDDING REQUIREMENTS

Embedding mặc định:

openai/text-embedding-3-large

Thiết kế code để có thể dễ dàng thay đổi embedding model sau này.

---

# SPEECH TO TEXT

Sử dụng Groq API.

Hỗ trợ:

* whisper-large-v3
* whisper-large-v3-turbo

Cho phép người dùng chọn model.

Không hard-code model.

---

# GRAPH DATABASE

Sử dụng Neo4j.

Thiết kế graph schema gồm:

Document

Chunk

Entity

Relationship

ModalityMetadata

Ví dụ:

(Document)-[:HAS_CHUNK]->(Chunk)

(Chunk)-[:MENTIONS]->(Entity)

(Entity)-[:RELATED_TO]->(Entity)

(Document)-[:HAS_MODALITY]->(ModalityMetadata)

Tạo ví dụ Cypher Query cho retrieval.

---

# RAG ARCHITECTURE

Sử dụng:

GraphRAG + Hybrid Retrieval

Luồng:

Upload File

↓

RAG-Anything Parsing

↓

Chunking

↓

Entity Extraction

↓

Relationship Extraction

↓

Store Graph in Neo4j

↓

Graph Retrieval

*

Vector Retrieval

↓

Context Fusion

↓

LLM

↓

Streaming Response

---

# MICROSERVICES

Tách thành các service riêng.

1. frontend

Next.js

2. api-gateway

FastAPI

3. ingestion-service

Nhiệm vụ:

* upload
* parsing
* gọi RAG-Anything
* chunking
* entity extraction
* graph building

4. retrieval-service

Nhiệm vụ:

* GraphRAG retrieval
* Neo4j query
* hybrid retrieval

5. llm-service

Nhiệm vụ:

* Gemini
* OpenRouter
* model management

6. speech-service

Nhiệm vụ:

* Groq Whisper

7. neo4j

Graph Database

---

# API DESIGN

API Gateway:

POST /chat

POST /upload

POST /transcribe

GET /health

GET /providers

GET /models

---

Ingestion Service:

POST /ingest

GET /health

---

Retrieval Service:

POST /retrieve

GET /health

---

LLM Service:

POST /generate

POST /stream

GET /providers

GET /models

GET /health

---

Speech Service:

POST /transcribe

GET /health

---

# FRONTEND REQUIREMENTS

Xây dựng giao diện hoàn chỉnh.

Bao gồm:

1. Chat Interface

2. Streaming Response

3. Upload File

4. Upload Audio

5. Upload Video

6. Upload Image

7. Upload PDF

8. Upload DOCX

9. Chọn LLM Provider

* Gemini
* OpenRouter

10. Chọn Model

11. Chọn Whisper Model

12. Hiển thị trạng thái ingest

13. Hiển thị trạng thái processing

14. Hiển thị lịch sử chat

15. Responsive UI

---

# DEVELOPMENT ENVIRONMENT

Đây là project phục vụ DEVELOPMENT.

KHÔNG cần production deployment.

KHÔNG cần Kubernetes.

KHÔNG cần CI/CD.

KHÔNG cần tối ưu production.

Ưu tiên:

* dễ code
* dễ debug
* dễ mở rộng
* hot reload

---

# HOT RELOAD REQUIREMENTS

Khi sửa code trên máy host:

Container phải tự reload.

KHÔNG được yêu cầu build lại image.

Yêu cầu:

Next.js:

npm run dev hoặc pnpm dev

FastAPI:

uvicorn --reload

Docker Compose:

mount source code bằng volume

Code thay đổi phải phản ánh ngay lập tức.

---

# DOCKER REQUIREMENTS

Chỉ tạo Docker cho môi trường development.

Tạo:

Dockerfile.dev

cho:

* frontend
* api-gateway
* ingestion-service
* retrieval-service
* llm-service
* speech-service

Tạo:

docker-compose.dev.yml

Có:

* volume mounting
* hot reload
* network configuration
* Neo4j

Không hard-code secrets.

Dùng:

.env

---

# DOCKERIGNORE

Tạo .dockerignore phù hợp.

Frontend:

* node_modules
* .next
* .git

Backend:

* **pycache**
* .venv
* .git
* *.pyc

---

# CONFIGURATION

Tạo:

.env.example

Bao gồm:

OPENROUTER_API_KEY

GEMINI_API_KEY

GROQ_API_KEY

NEO4J_URI

NEO4J_USERNAME

NEO4J_PASSWORD

DEFAULT_LLM_PROVIDER

DEFAULT_LLM_MODEL

DEFAULT_EMBEDDING_MODEL

DEFAULT_WHISPER_MODEL

---

# PROJECT STRUCTURE

Thiết kế folder structure hoàn chỉnh.

Giải thích lý do cho từng folder.

---

# OUTPUT REQUIREMENTS

Hãy tạo:

1. Kiến trúc tổng thể

2. Folder Structure

3. Frontend Source Code

4. API Gateway Source Code

5. Ingestion Service Source Code

6. Retrieval Service Source Code

7. LLM Service Source Code

8. Speech Service Source Code

9. Neo4j Integration

10. Dockerfile.dev cho từng service

11. docker-compose.dev.yml

12. .env.example

13. .dockerignore

14. README.md

15. Hướng dẫn chạy project

16. Luồng xử lý GraphRAG

17. Luồng xử lý đa phương tiện

18. Giải thích cách tích hợp RAG-Anything

19. Giải thích cách tích hợp Neo4j

20. Giải thích cách tích hợp Gemini/OpenRouter

21. Giải thích cách tích hợp Groq Whisper

Code phải rõ ràng, có cấu trúc tốt, dễ mở rộng, dễ maintain.

Không tạo code demo quá sơ sài.

Không bỏ qua các thành phần quan trọng.

Không sửa source code trong folder RAG-Anything.

Chỉ sử dụng folder đó như tài liệu tham khảo để xây dựng project mới.
