# 🌐 Multimodal GraphRAG Chatbot Platform

<div align="center">

<img src="https://readme-typing-svg.herokuapp.com?font=Fira+Code&weight=600&size=26&pause=1200&color=2563EB&center=true&vCenter=true&width=900&lines=Multimodal+GraphRAG+Platform;Knowledge+Graph+%2B+Hybrid+Retrieval;Reasoning+Across+PDF%2C+Images%2C+Audio+and+Video" alt="Typing banner" />

<p>
  <img src="https://img.shields.io/badge/GraphRAG-Knowledge_Graph-0F172A?style=for-the-badge&logo=neo4j&logoColor=white" alt="GraphRAG badge" />
  <img src="https://img.shields.io/badge/Hybrid_Retrieval-Vector_%2B_Graph-0EA5E9?style=for-the-badge&logo=databricks&logoColor=white" alt="Hybrid retrieval badge" />
  <img src="https://img.shields.io/badge/Multimodal-PDF_%7C_Image_%7C_Audio_%7C_Video-7C3AED?style=for-the-badge&logo=googlecloud&logoColor=white" alt="Multimodal badge" />
</p>

<p>
  <img src="https://skillicons.dev/icons?i=python,fastapi,nextjs,ts,docker,neo4j&theme=light" alt="Core stack icons" />
</p>

<p>
  <img src="https://img.shields.io/badge/Gemini-LLM-10B981?style=flat-square&logo=googlegemini&logoColor=white" alt="Gemini badge" />
  <img src="https://img.shields.io/badge/OpenRouter-Inference-111827?style=flat-square&logo=openai&logoColor=white" alt="OpenRouter badge" />
  <img src="https://img.shields.io/badge/Groq-Whisper-F59E0B?style=flat-square&logo=groq&logoColor=white" alt="Groq badge" />
</p>

<p>
  🧠 <a href="#1-overall-system-architecture">Architecture</a> •
  🔄 <a href="#3-graphrag-pipeline-flow">Pipeline</a> •
  🚀 <a href="#6-run-instructions">Run Guide</a>
</p>

</div>

Welcome to the **Multimodal GraphRAG Chatbot** system - a platform for building a knowledge graph and hybrid retrieval pipeline from multimodal data including PDF, Word (DOCX), Text, Markdown, Image, Audio, and Video.

The project is designed with a modern **Microservices** architecture, combining the graph and vector storage power of **Neo4j**, multimodal extraction capabilities from **RAG-Anything**, intelligent LLM orchestration through **Gemini API** and **OpenRouter**, and ultra-fast speech-to-text conversion from **Groq Whisper**.

<div align="center">

<img src="image/pipeline.png" alt="GraphRAG pipeline diagram" width="900" />

<p><i>End-to-end GraphRAG pipeline overview.</i></p>

</div>

---

## 1. Overall System Architecture

The system includes 7 independent services communicating over the internal Docker network (`graphrag-net`):

1. **`frontend` (Next.js - Port 3000)**: Glassmorphism chatbot UI, parameter configuration panel, drag-and-drop multimodal document area, and graph synchronization status monitor.
2. **`api-gateway` (FastAPI - Port 8000)**: Single entry point for client requests, data flow orchestration, SSE response streaming, and service health report aggregation.
3. **`ingestion-service` (FastAPI - Port 8001)**: Extracts multimodal content, splits text into semi-structured chunks, calls the LLM to extract entities/relationships, and builds the corresponding graph structure in Neo4j.
4. **`retrieval-service` (FastAPI - Port 8002)**: Accepts queries, performs vector search in parallel with graph traversal on Neo4j, fuses context, and injects multimodal tags.
5. **`llm-service` (FastAPI - Port 8003)**: Abstraction layer for LLMs, supporting embeddings generation (`text-embedding-3-large`), asynchronous text generation, and SSE streaming from OpenRouter and Gemini.
6. **`speech-service` (FastAPI - Port 8004)**: Integrates the Groq API to convert audio from video/audio files into text via Whisper v3 / v3-turbo.
7. **`neo4j` (Graph Database - Ports 7474 / 7687)**: Graph database that manages the knowledge network structure and executes natural vector similarity search queries.

---

## 2. Folder Structure

```
Multimodal-GraphRAG-Chatbot/
├── api-gateway/               # API orchestration & SSE streaming
│   ├── Dockerfile.dev
│   ├── requirements.txt
│   └── main.py
├── ingestion-service/         # File ingestion & graph extraction
│   ├── Dockerfile.dev
│   ├── requirements.txt
│   ├── neo4j_client.py        # Client for schema initialization & graph writes
│   └── main.py
├── retrieval-service/         # Hybrid retrieval (Vector + Graph)
│   ├── Dockerfile.dev
│   ├── requirements.txt
│   └── main.py
├── llm-service/               # Abstraction layer for Gemini & OpenRouter
│   ├── Dockerfile.dev
│   ├── requirements.txt
│   └── main.py
├── speech-service/            # Groq Whisper STT integration
│   ├── Dockerfile.dev
│   ├── requirements.txt
│   └── main.py
├── frontend/                  # Next.js App Router client (Glassmorphism)
│   ├── src/
│   │   ├── app/
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx
│   │   │   └── globals.css
│   ├── package.json
│   ├── tsconfig.json
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── next.config.js
│   └── Dockerfile.dev
├── docker-compose.dev.yml     # Orchestration for the dev environment
├── .env.example               # Environment configuration template
└── .dockerignore              # Excludes unnecessary folders during build
```

---

## 3. GraphRAG Pipeline Flow

```
[User submits a question]
       │
       ▼
[Generate query vector via LLM Service]
       │
       ├──────────────────────────────────────────┐
       ▼                                          ▼
[Neo4j: Vector Search]                    [Neo4j: Graph Traversal]
- Query the `chunk_embeddings` index      - Match relevant entities from retrieved chunks
- Retrieve the most similar Top-K chunks  - Traverse linked entities and relationships (1-2 hops)
       │                                          │
       └───────────────────┬──────────────────────┘
                           ▼
                 [Context Fusion Layer]
                 - Aggregate chunk passages
                 - Combine entity descriptions + RDF-style relationships
                 - Attach ModalityMetadata annotations (if any)
                           │
                           ▼
                  [Assemble system prompt]
                           │
                           ▼
                 [LLM streams SSE response]
```

---

## 4. Multimodal Pipeline Flow

* **Text Documents (PDF, DOCX, TXT, MD)**:
  * Extract the original text structure through a pipeline similar to **RAG-Anything**.
  * Split into semantic text chunks (with cross-links).
* **Images (PNG, JPG, WEBP,...)**:
  * Automatically send images to a VLM model (Gemini or GPT-4o Vision) for detailed analysis.
  * Store image metadata as `ModalityMetadata` nodes.
  * Image descriptions are linked to chunks and vector-indexed to support image-context retrieval.
* **Audio & Video (MP3, WAV, M4A, MP4,...)**:
  * Extract the audio stream and send it to the **Speech Service**.
  * **Groq Whisper** performs ultra-fast speech-to-text conversion.
  * The resulting transcript continues through semantic chunking, linked entity extraction, and knowledge graph storage like regular text.

---

## 5. Technical Integrations

### 5.1. RAG-Anything Integration
The system follows the multimodal analysis philosophy of RAG-Anything: splitting documents into two main parts - plain text and visual metadata (`ModalityMetadata`). This preserves the multimodal structure while helping the LLM accurately reference attached files in its responses.

### 5.2. Neo4j Integration
Neo4j plays a dual role:
1. **Knowledge Graph Storage**: Relationships between documents, chunks, and entities are optimized through the model:
   `(Document)-[:HAS_CHUNK]->(Chunk)-[:MENTIONS]->(Entity)-[:RELATED_TO]->(Entity)`
2. **Vector Search**: With Neo4j 5+, vector indexes can be created directly on `Chunk` nodes:
   ```cypher
   CALL db.index.vector.queryNodes('chunk_embeddings', $top_k, $query_embedding)
   ```
   This removes the need for a separate vector database (such as Pinecone/Chroma), enabling highly unified data management and hybrid querying within a single Cypher statement.

### 5.3. Gemini & OpenRouter Integration
The LLM Service provides a unified interface to route requests to:
- **OpenRouter**: An OpenAI SDK-compatible gateway that can call `openai/gpt-4o-mini` or other open-source models.
- **Google Gemini**: Uses the newer `google-genai` SDK to interact directly with free Gemini models such as `gemini-3.5-flash` and `gemini-2.5-pro`.

### 5.4. Groq Whisper Integration
Audio and video files are forwarded to the Speech Service. It uses the `groq` SDK and Groq's ultra-fast LPU hardware to run the `whisper-large-v3` or `whisper-large-v3-turbo` models in under one second for typical audio segments.

---

## 6. Run Instructions

### 🛠 System Requirements
- **Docker** and **Docker Compose** are installed.
- API keys are available for **OpenRouter**, **Gemini**, and **Groq**.

### 🚀 Startup Steps

1. **Clone the project and move to the root directory**:
   ```bash
   cd C:\Users\ADMIN\Desktop\GraphRAG\Multimodal-GraphRAG-Chatbot
   ```

2. **Configure the environment file**:
   Copy `.env.example` to `.env` and fill in your API keys:
   ```bash
   cp .env.example .env
   ```
   *(Open `.env` in your editor and provide `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, and `GROQ_API_KEY`.)*

3. **Start all microservices with Docker Compose**:
   ```bash
   docker compose -f docker-compose.dev.yml up --build
   ```
   *This command automatically pulls base images, installs dependencies for each service, configures the network, and starts Next.js in development mode (port 3000), the FastAPI Gateway (port 8000), and Neo4j (ports 7474/7687).*

4. **Access the application**:
   - User interface: [http://localhost:3000](http://localhost:3000)
   - Neo4j graph admin panel: [http://localhost:7474](http://localhost:7474) (Username: `neo4j`, Password: `password123`)
   - API Gateway OpenAPI docs: [http://localhost:8000/docs](http://localhost:8000/docs)

5. **Neo4j login**:
  - Open [http://localhost:7474](http://localhost:7474)
  - Username: `neo4j`
  - Password: `password123`
  - Click **Connect** to access the Neo4j Browser

6. **How to test the system**:
   - **Step 1**: Open the Next.js interface and click the "Ingest Document / Media" button to upload a research PDF, design image, or short interview audio/video clip.
   - **Step 2**: Wait a few seconds while the system performs chunking, identifies the entity graph in Neo4j, and runs speech-to-text for multimodal files.
   - **Step 3**: Choose an LLM provider (for example: Gemini) and model (for example: `gemini-3.5-flash`).
   - **Step 4**: Enter a question in the chat box (Example: *"What are the main entities discussed in the document?"*). The system will immediately run hybrid graph retrieval and display a smooth streaming response along with referenced graph metadata tags.

### 🐳 Common Docker Compose Commands

Below is a cheat sheet of useful commands for managing your microservices environment:

| Task | Command |
| --- | --- |
| **Start environment (with build/rebuild)** | `docker compose -f docker-compose.dev.yml up --build` |
| **Start environment (fast start, using cache)** | `docker compose -f docker-compose.dev.yml up` |
| **Start in background (detached)** | `docker compose -f docker-compose.dev.yml up -d` |
| **Stop environment** | `docker compose -f docker-compose.dev.yml down` |
| **Stop and wipe database/volumes** | `docker compose -f docker-compose.dev.yml down -v` |
| **Check container statuses** | `docker compose -f docker-compose.dev.yml ps` |
| **View logs for all services** | `docker compose -f docker-compose.dev.yml logs -f` |
| **View logs for a specific service** | `docker compose -f docker-compose.dev.yml logs -f <service-name>` |
| **Restart a specific service** | `docker compose -f docker-compose.dev.yml restart <service-name>` |
| **Run terminal inside container (Bash)** | `docker compose -f docker-compose.dev.yml exec <service-name> bash` |
| **Run terminal inside container (Alpine/Sh)** | `docker compose -f docker-compose.dev.yml exec <service-name> sh` |

#### Available Service Names:
* `neo4j` (Graph database)
* `llm-service` (LLM proxy & embedder)
* `speech-service` (Groq Whisper STT)
* `ingestion-service` (Docling parser & extraction)
* `retrieval-service` (Hybrid index searcher)
* `api-gateway` (Streaming Gateway orchestrator)
* `frontend` (Next.js client)

*Example: to view active ingestion logs in real-time:*
```bash
docker compose -f docker-compose.dev.yml logs -f ingestion-service
```

### 6.1. How to view the graph in the web UI

- The **Knowledge Graph Subgraph** panel in the web UI does **not** show the entire database graph.
- It renders only the **active reasoning subgraph** returned for the current query, meaning the chunks, entities, relationships, and modality nodes that were retrieved for that question.
- To see a different part of the graph, ask a more specific question in the chat so the backend fetches a different subgraph.
- Click a node in the panel to inspect its metadata and Neo4j properties in the details area.
- If the subgraph is too dense or incomplete, use Neo4j Browser to inspect the full graph directly.

**Recommended queries for the web graph panel**

- `What are the main entities in this document?`
- `Show the relationships between the key people, organizations, and topics.`
- `Which chunks mention <entity-name>?`
- `What image/audio metadata is linked to this topic?`

### 6.2. How to view the full graph in Neo4j Browser

1. Open [http://localhost:7474](http://localhost:7474)
2. Login with:
   - Username: `neo4j`
   - Password: `password123`
3. Run Cypher queries in the Neo4j Browser command bar.

**Useful Cypher queries**

Show a sample of the graph:

```cypher
MATCH (n)
RETURN n
LIMIT 100
```

Show chunks, entities, and their relationships:

```cypher
MATCH (c:Chunk)-[r]->(n)
RETURN c, r, n
LIMIT 150
```

Show only entity-to-entity relationships:

```cypher
MATCH (e1:Entity)-[r]->(e2:Entity)
RETURN e1, r, e2
LIMIT 150
```

Expand around one entity:

```cypher
MATCH p=(e:Entity {name: "your_entity_name"})-[*1..2]-(n)
RETURN p
LIMIT 100
```

Find chunks mentioning one entity:

```cypher
MATCH (c:Chunk)-[:MENTIONS]->(e:Entity {name: "your_entity_name"})
RETURN c, e
LIMIT 100
```

Show multimodal metadata nodes:

```cypher
MATCH (m:ModalityMetadata)
RETURN m
LIMIT 100
```

### 6.3. Practical note about graph visibility

- The web UI is intended for **query-time subgraph inspection**, not full graph exploration.
- For full exploration, filtering, hop expansion, and large-graph visualization, Neo4j Browser is the correct tool.
- If you want the web graph to support better pan/zoom, fit-to-screen, or full-database browsing, that needs a frontend enhancement in `frontend/src/app/page.tsx`.

---

## 📸 System Snapshots

<div align="center">

<img src="image/neo4j_browser.png" alt="Neo4j Browser graph view" width="900" />

<p><i>Neo4j Browser graph exploration.</i></p>

</div>

<div align="center">

<img src="image/docker_container.png" alt="Docker containers running services" width="900" />

<p><i>Docker containers for all microservices.</i></p>

</div>

<div align="center">

<img src="image/frontend.png" alt="GraphRAG chatbot web interface" width="900" />

<p><i>GraphRAG chatbot web interface.</i></p>

</div>

## 7. References

| Item | Link |
| --- | --- |
| RAG-Anything (GitHub) | https://github.com/HKUDS/RAG-Anything |
| Neo4j Docker Guide | https://neo4j.com/docs/operations-manual/current/docker/introduction/ |
| Neo4j Docs | https://neo4j.com/docs/ |
| Paper: RAG Anything (arXiv) | http://arxiv.org/abs/2510.12323 |

## 🔗 Project GitHub

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&height=120&section=header"/>

<p align="center">
  <a href="https://github.com/Kietnehi">
    <img src="https://github.com/Kietnehi.png" width="140" height="140" style="border-radius: 50%; border: 4px solid #A371F7;" alt="GraphRAG Avatar"/>
  </a>
</p>

<h3>🌐 Multimodal GraphRAG</h3>

<a href="https://github.com/Kietnehi">
  <img src="https://readme-typing-svg.herokuapp.com?font=Fira+Code&pause=1000&color=236AD3&background=00000000&center=true&vCenter=true&width=500&lines=Multimodal+GraphRAG+System;Powered+by+RAG+Anything;Reasoning+over+Text+Images+Tables+%26+PDFs;Knowledge+Graph+Enhanced+Retrieval" alt="Typing SVG" />
</a>

<br/><br/>

<p align="center">
  <img src="https://img.shields.io/badge/RAG_Anything-Multimodal_RAG-0056D2?style=flat-square&logo=openai&logoColor=white" alt="RAG Anything"/>
  <img src="https://img.shields.io/badge/GraphRAG-Knowledge_Graph_Retrieval-FF4B4B?style=flat-square&logo=neo4j&logoColor=white" alt="GraphRAG"/>
</p>

<h3>🛠 Tech Stack</h3>
<p align="center">
  <a href="https://skillicons.dev">
    <img src="https://skillicons.dev/icons?i=docker,python,react,nodejs,mongodb,git,fastapi,pytorch&theme=light" alt="Tech Stack"/>
  </a>
</p>

<br/>

<h3>🌟 Multimodal GraphRAG Using RAG Anything</h3>

<p align="center">
  <a href="https://github.com/Kietnehi/GraphRAG-RAGAnything">
    <img src="https://img.shields.io/github/stars/Kietnehi/GraphRAG-RAGAnything?style=for-the-badge&color=yellow" alt="Stars"/>
    <img src="https://img.shields.io/github/forks/Kietnehi/GraphRAG-RAGAnything?style=for-the-badge&color=orange" alt="Forks"/>
    <img src="https://img.shields.io/github/issues/Kietnehi/GraphRAG-RAGAnything?style=for-the-badge&color=red" alt="Issues"/>
  </a>
</p>

<!-- Dynamic quote -->
<p align="center">
  <img src="https://quotes-github-readme.vercel.app/api?type=horizontal&theme=dark" alt="Daily Quote"/>
</p>

<p align="center">
  <i>
    Multimodal GraphRAG powered by RAG Anything for reasoning across
    documents, images, tables, and knowledge graphs.
  </i>
</p>

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&height=80&section=footer"/>

</div>
