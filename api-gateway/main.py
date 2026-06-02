import os
import logging
from typing import List, Dict, Any, Optional
from fastapi import FastAPI, HTTPException, UploadFile, File, Form, Depends
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import httpx
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("api-gateway")

app = FastAPI(title="API Gateway", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Service endpoints configuration
INGESTION_SERVICE_URL = os.getenv("INGESTION_SERVICE_URL", "http://ingestion-service:8001")
RETRIEVAL_SERVICE_URL = os.getenv("RETRIEVAL_SERVICE_URL", "http://retrieval-service:8002")
LLM_SERVICE_URL = os.getenv("LLM_SERVICE_URL", "http://llm-service:8003")
SPEECH_SERVICE_URL = os.getenv("SPEECH_SERVICE_URL", "http://speech-service:8004")

class ChatRequest(BaseModel):
    query: str
    provider: str = Field(default="openrouter")
    model: str = Field(default="openai/gpt-4o-mini")
    embedding_model: str = Field(default="openai/text-embedding-3-large")
    top_k: int = Field(default=5)
    temperature: float = Field(default=0.7)
    max_tokens: int = Field(default=1024)
    document_ids: Optional[List[str]] = Field(default=None)

class GraphRequest(BaseModel):
    document_ids: Optional[List[str]] = Field(default=None)

@app.get("/health")
async def health():
    services = {
        "api-gateway": "healthy",
        "ingestion-service": "unknown",
        "retrieval-service": "unknown",
        "llm-service": "unknown",
        "speech-service": "unknown"
    }
    
    # Ping services
    async with httpx.AsyncClient(timeout=2.0) as client:
        for name, url in [
            ("ingestion-service", INGESTION_SERVICE_URL),
            ("retrieval-service", RETRIEVAL_SERVICE_URL),
            ("llm-service", LLM_SERVICE_URL),
            ("speech-service", SPEECH_SERVICE_URL)
        ]:
            try:
                resp = await client.get(f"{url}/health")
                if resp.status_code == 200:
                    services[name] = resp.json()
                else:
                    services[name] = f"error: {resp.status_code}"
            except Exception as e:
                services[name] = f"offline: {str(e)}"
                
    return {
        "gateway_status": "healthy",
        "services": services
    }

@app.get("/providers")
async def get_providers():
    async with httpx.AsyncClient() as client:
        try:
            resp = await client.get(f"{LLM_SERVICE_URL}/providers")
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"LLM Service offline: {str(e)}")

@app.get("/models")
async def get_models():
    async with httpx.AsyncClient() as client:
        try:
            resp = await client.get(f"{LLM_SERVICE_URL}/models")
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"LLM Service offline: {str(e)}")

@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    embedding_model: str = Form(default="openai/text-embedding-3-large")
):
    async with httpx.AsyncClient(timeout=300.0) as client:
        try:
            # Forward uploaded file and selected embedding model to Ingestion Service
            file_content = await file.read()
            files = {"file": (file.filename, file_content, file.content_type)}
            data = {"embedding_model": embedding_model}
            resp = await client.post(f"{INGESTION_SERVICE_URL}/ingest", files=files, data=data)
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error forwarding file: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Ingestion Service failed: {str(e)}")

@app.get("/ingest/{doc_id}/status")
async def get_ingest_status(doc_id: str):
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(f"{INGESTION_SERVICE_URL}/ingest/{doc_id}/status")
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error proxying ingestion status request for {doc_id}: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Ingestion status lookup failed: {str(e)}")

@app.post("/transcribe")
async def transcribe_file(
    file: UploadFile = File(...),
    model: str = Form(default="whisper-large-v3")
):
    async with httpx.AsyncClient(timeout=300.0) as client:
        try:
            # Forward to Speech Service
            file_content = await file.read()
            files = {"file": (file.filename, file_content, file.content_type)}
            data = {"model": model}
            resp = await client.post(f"{SPEECH_SERVICE_URL}/transcribe", files=files, data=data)
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error in transcription routing: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Speech Service failed: {str(e)}")

@app.post("/chat")
async def chat(req: ChatRequest):
    try:
        # 1. Fetch Multimodal GraphRAG context
        logger.info(f"Gateway requesting retrieval context for query: '{req.query}', document_ids={req.document_ids}")
        async with httpx.AsyncClient(timeout=45.0) as client:
            retrieval_resp = await client.post(
                f"{RETRIEVAL_SERVICE_URL}/retrieve",
                json={
                    "query": req.query,
                    "top_k": req.top_k,
                    "embedding_model": req.embedding_model,
                    "document_ids": req.document_ids
                }
            )
            retrieval_resp.raise_for_status()
            retrieval_data = retrieval_resp.json()
            fused_context = retrieval_data["fused_context"]

        # 2. Enrich prompt with instructions and Knowledge Graph structural mapping
        system_instruction = f"""You are Antigravity, a premium Multimodal GraphRAG AI Chatbot.
Answer the user's prompt by utilizing the unified multimodal search context below, which is constructed by merging semantic text vector indexes and structural Knowledge Graph entities/relationships in Neo4j.

Provide clear, professional answers. Formulate conclusions based on the verified facts in the context.
If the context contains relevant information, reference matching nodes or links explicitly.
If the retrieved chunks don't contain enough details, answer based on your overall knowledge but make sure to clarify which parts are outside the custom knowledge database.

=== RETRIEVED SEMANTIC AND GRAPH CONTEXT ===
{fused_context}
"""

        # 3. Request LLM Service SSE Stream and proxy it to Next.js
        async def event_stream_proxy():
            # First, yield the retrieved graph metadata so the frontend can render the subgraph in real-time!
            import json
            yield f"data: {json.dumps({'type': 'metadata', 'graph': retrieval_data})}\n\n"
            
            async with httpx.AsyncClient(timeout=120.0) as client:
                try:
                    async with client.stream(
                        "POST",
                        f"{LLM_SERVICE_URL}/stream",
                        json={
                            "prompt": req.query,
                            "system_prompt": system_instruction,
                            "provider": req.provider,
                            "model": req.model,
                            "temperature": req.temperature,
                            "max_tokens": req.max_tokens
                        }
                    ) as response:
                        response.raise_for_status()
                        async for line in response.aiter_lines():
                            if line:
                                yield f"{line}\n\n"
                except Exception as stream_err:
                    logger.error(f"Error in LLM stream: {str(stream_err)}")
                    yield f"data: {json.dumps({'error': f'Streaming failure: {str(stream_err)}'})}\n\n"

        return StreamingResponse(event_stream_proxy(), media_type="text/event-stream")

    except Exception as e:
        logger.error(f"Chat execution failed: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Chat execution failed: {str(e)}")

@app.get("/documents")
async def list_documents():
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(f"{RETRIEVAL_SERVICE_URL}/documents")
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error proxying list documents request: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

@app.delete("/documents/{doc_id}")
async def delete_document(doc_id: str):
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.delete(f"{RETRIEVAL_SERVICE_URL}/documents/{doc_id}")
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error proxying delete document request: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

@app.post("/graph")
async def get_graph(req: GraphRequest):
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(f"{RETRIEVAL_SERVICE_URL}/graph", json={"document_ids": req.document_ids})
            resp.raise_for_status()
            return resp.json()
        except Exception as e:
            logger.error(f"Error proxying get graph request: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
