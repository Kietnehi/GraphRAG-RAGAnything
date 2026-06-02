import os
import uuid
import json
import logging
import hashlib
from typing import Dict, Any, Optional, List
from fastapi import FastAPI, HTTPException, UploadFile, File, Form, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import httpx
from dotenv import load_dotenv
from pypdf import PdfReader
from docx import Document
import torch

# RAG-Anything and LightRAG imports
from raganything import RAGAnything, RAGAnythingConfig
from raganything.utils import separate_content
from raganything.parser import MineruExecutionError
from lightrag.utils import EmbeddingFunc

from neo4j_client import Neo4jClient

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ingestion-service")

app = FastAPI(title="Ingestion Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)
DEFAULT_RAG_PARSER = os.getenv("RAG_PARSER", "mineru")
MINERU_BACKEND = os.getenv(
    "MINERU_BACKEND",
    "hybrid-auto-engine" if torch.cuda.is_available() else "pipeline",
)
MINERU_METHOD = os.getenv("MINERU_METHOD", "auto")

# Service URLs
LLM_SERVICE_URL = os.getenv("LLM_SERVICE_URL", "http://llm-service:8003")
SPEECH_SERVICE_URL = os.getenv("SPEECH_SERVICE_URL", "http://speech-service:8004")

neo4j_client = Neo4jClient()
ingestion_jobs: Dict[str, Dict[str, Any]] = {}

@app.on_event("startup")
def startup():
    logger.info("Initializing Neo4j schema and vector indexes...")
    neo4j_client.initialize_database()

@app.on_event("shutdown")
def shutdown():
    neo4j_client.close()

@app.get("/health")
def health():
    return {
        "status": "healthy",
        "neo4j_connected": neo4j_client.driver is not None,
        "upload_directory": UPLOAD_DIR
    }

def get_file_hash(content: bytes) -> str:
    return hashlib.md5(content).hexdigest()

def update_ingestion_job(doc_id: str, **fields: Any) -> None:
    current = ingestion_jobs.get(doc_id, {}).copy()
    current.update(fields)
    ingestion_jobs[doc_id] = current


def extract_text_with_basic_fallback(file_path: str, doc_type: str) -> str:
    if doc_type == "pdf":
        reader = PdfReader(file_path)
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        return "\n\n".join(page for page in pages if page).strip()

    if doc_type == "docx":
        document = Document(file_path)
        paragraphs = [paragraph.text.strip() for paragraph in document.paragraphs]
        return "\n".join(paragraph for paragraph in paragraphs if paragraph).strip()

    if doc_type in {"txt", "md"}:
        with open(file_path, "r", encoding="utf-8", errors="ignore") as file:
            return file.read().strip()

    raise ValueError(f"No basic fallback extractor for document type: {doc_type}")

# LLM Completer wrapper for RAG-Anything library
async def rag_llm_model_func(prompt, system_prompt=None, history_messages=[], **kwargs):
    async with httpx.AsyncClient(timeout=90.0) as client:
        try:
            resp = await client.post(f"{LLM_SERVICE_URL}/generate", json={
                "prompt": prompt,
                "system_prompt": system_prompt,
                "provider": os.getenv("DEFAULT_LLM_PROVIDER", "openrouter"),
                "model": os.getenv("DEFAULT_LLM_MODEL", "openai/gpt-4o-mini"),
                "temperature": 0.3
            })
            resp.raise_for_status()
            return resp.json()["text"]
        except Exception as e:
            logger.error(f"RAG-Anything LLM callback failed: {str(e)}")
            return "Error calling completion"

# VLM vision completer wrapper for RAG-Anything image processing
async def rag_vision_model_func(prompt, system_prompt=None, history_messages=[], image_data=None, messages=None, **kwargs):
    # Pass along to our LLM completion service
    return await rag_llm_model_func(prompt, system_prompt)


async def extract_graph_from_chunk(text: str) -> Dict[str, Any]:
    prompt = f"""
    You are an expert Knowledge Graph building assistant. Analyze the text below and extract:
    1. Entities: Key concepts, technologies, people, organizations, locations, or items. Each entity must have:
       - 'name': Clear, descriptive name (nouns/terms)
       - 'type': Standard category (e.g., Person, Organization, Location, Technology, Concept, Event)
       - 'description': Brief summary of what this entity is based on the text.
    2. Relationships: Semantic links between the extracted entities. Each relationship must have:
       - 'source': Name of the starting entity (must match an extracted entity name)
       - 'target': Name of the destination entity (must match an extracted entity name)
       - 'type': Short action/verb phrase indicating the link (capitalized with underscores, e.g., INVENTED, LEADS_TO, CREATED_BY, PART_OF, RELATED_TO)
       - 'description': Short context of the relationship.

    Format your response EXACTLY as a valid JSON object:
    {{
      "entities": [
         {{"name": "Python", "type": "Technology", "description": "A high-level programming language."}}
      ],
      "relationships": [
         {{"source": "Python", "target": "Guido van Rossum", "type": "CREATED_BY", "description": "Guido created Python."}}
      ]
    }}

    If no clear entities or relationships are present, return an empty object with empty lists.
    Text to analyze:
    {text}
    """
    async with httpx.AsyncClient(timeout=90.0) as client:
        try:
            resp = await client.post(f"{LLM_SERVICE_URL}/generate", json={
                "prompt": prompt,
                "system_prompt": "You are a precise data extractor. Only output valid JSON blocks.",
                "provider": os.getenv("DEFAULT_LLM_PROVIDER", "openrouter"),
                "model": os.getenv("DEFAULT_LLM_MODEL", "openai/gpt-4o-mini"),
                "temperature": 0.1
            })
            resp.raise_for_status()
            raw_text = resp.json()["text"].strip()
            
            # Clean up potential markdown JSON formatting
            if raw_text.startswith("```json"):
                raw_text = raw_text.replace("```json", "", 1)
            if raw_text.endswith("```"):
                raw_text = raw_text.rsplit("```", 1)[0]
            raw_text = raw_text.strip()
            
            return json.loads(raw_text)
        except Exception as e:
            logger.error(f"Failed to extract graph from chunk: {str(e)}")
            return {"entities": [], "relationships": []}

async def process_file_ingestion(file_path: str, filename: str, doc_type: str, doc_id: str, embedding_model: str):
    logger.info(f"RAG-Anything Ingestion starting for: {filename} ({doc_type}) using {embedding_model}")
    logger.info(
        "MinerU runtime configuration: parser=%s backend=%s method=%s cuda_available=%s",
        DEFAULT_RAG_PARSER,
        MINERU_BACKEND,
        MINERU_METHOD,
        torch.cuda.is_available(),
    )
    update_ingestion_job(
        doc_id,
        status="processing",
        stage="parsing",
        message="Parsing document content..."
    )
    
    text_content = ""
    modalities = []
    used_basic_fallback = False

    # Embedding wrapper for RAG-Anything library dynamically configured per request
    async def rag_embed_func(texts: List[str]) -> List[List[float]]:
        async with httpx.AsyncClient(timeout=45.0) as client:
            try:
                resp = await client.post(f"{LLM_SERVICE_URL}/embed", json={
                    "texts": texts,
                    "model": embedding_model
                })
                resp.raise_for_status()
                return resp.json()["embeddings"]
            except Exception as e:
                logger.error(f"RAG-Anything Embed callback failed: {str(e)}")
                # Fallback mock embeddings
                return [[0.0] * 3072 for _ in texts]

    async def get_embedding(text: str) -> List[float]:
        embeddings = await rag_embed_func([text])
        return embeddings[0]

    # Initialize RAG-Anything Configuration
    rag_config = RAGAnythingConfig(
        working_dir="./rag_storage",
        parser=DEFAULT_RAG_PARSER,
        parse_method=MINERU_METHOD,
        enable_image_processing=True,
        enable_table_processing=True,
        enable_equation_processing=True,
    )

    # Initialize LightRAG EmbeddingFunc object
    embedding_func_obj = EmbeddingFunc(
        embedding_dim=3072,
        max_token_size=8192,
        func=rag_embed_func
    )

    # Instantiate pre-built RAG-Anything framework
    rag = RAGAnything(
        config=rag_config,
        llm_model_func=rag_llm_model_func,
        vision_model_func=rag_vision_model_func,
        embedding_func=embedding_func_obj
    )

    try:
        # Step 1. Processing via RAG-Anything document parser
        if doc_type in ["pdf", "docx", "txt", "md", "png", "jpg", "jpeg", "webp", "bmp"]:
            logger.info(f"Calling RAG-Anything parser for document: {filename}")

            try:
                content_list, content_based_doc_id = await rag.parse_document(
                    file_path=file_path,
                    output_dir="./rag_storage/outputs",
                    parse_method=MINERU_METHOD,
                    backend=MINERU_BACKEND,
                )

                text_content, multimodal_items = separate_content(content_list)

                await rag.process_document_complete(
                    file_path=file_path,
                    output_dir="./rag_storage/outputs",
                    doc_id=doc_id,
                    parse_method=MINERU_METHOD,
                    backend=MINERU_BACKEND,
                )

                for item in multimodal_items:
                    modality_id = str(uuid.uuid4())
                    modality_type = item.get("type", "image")
                    caption = item.get("caption", f"Extracted {modality_type} attachment.")

                    modalities.append({
                        "id": modality_id,
                        "type": modality_type,
                        "caption": caption,
                        "filePath": item.get("filePath") or file_path
                    })
            except MineruExecutionError as mineru_error:
                if doc_type not in {"pdf", "docx", "txt", "md"}:
                    raise

                logger.warning(
                    "MinerU failed for %s; falling back to basic text extraction. Error: %s",
                    filename,
                    mineru_error,
                )
                used_basic_fallback = True
                update_ingestion_job(
                    doc_id,
                    stage="fallback",
                    message="MinerU failed. Falling back to basic text extraction."
                )
                text_content = extract_text_with_basic_fallback(file_path, doc_type)
        
        # Step 2. Handle audio/video files (delegated to speech service + transcripts parsing)
        elif doc_type in ["mp3", "wav", "m4a", "mp4", "mpeg", "avi", "mov"]:
            logger.info(f"Sending audio/video file {filename} to Speech Service...")
            async with httpx.AsyncClient(timeout=300.0) as client:
                with open(file_path, "rb") as f:
                    files = {"file": (filename, f.read())}
                    resp = await client.post(f"{SPEECH_SERVICE_URL}/transcribe", files=files)
                    resp.raise_for_status()
                    result = resp.json()
                    text_content = result["text"]
                    
                    modality_id = str(uuid.uuid4())
                    caption = f"Speech transcript for {filename}. Duration: {result.get('duration')}s"
                    modalities.append({
                        "id": modality_id,
                        "type": "audio" if doc_type in ["mp3", "wav", "m4a"] else "video",
                        "caption": caption,
                        "filePath": file_path
                    })

        # Final check for extracted text
        if not text_content.strip():
            text_content = f"Parsed document content of {filename}."

        if used_basic_fallback:
            logger.info("Continuing ingestion for %s with fallback-extracted text only.", filename)

        # Step 3. Chunking & Mapping the parsed outputs to Neo4j Graph
        update_ingestion_job(
            doc_id,
            status="processing",
            stage="graph_sync",
            message="Syncing chunks, embeddings, and graph data to Neo4j..."
        )
        chunk_size = 1000
        chunk_overlap = 200
        chunks = []
        
        start = 0
        while start < len(text_content):
            end = start + chunk_size
            chunks.append(text_content[start:end])
            if end >= len(text_content):
                break
            start += chunk_size - chunk_overlap

        # Populating Neo4j Database
        neo4j_client.create_document(doc_id=doc_id, name=filename, path=file_path, doc_type=doc_type)

        # Create modality nodes in Neo4j
        for mod in modalities:
            neo4j_client.create_modality(
                doc_id=doc_id,
                chunk_id=None,
                modality_id=mod["id"],
                modality_type=mod["type"],
                caption=mod["caption"],
                file_path=mod["filePath"]
            )

        # Ingest Chunks, Embeddings and Entity/Relationship Networks
        for index, chunk_text in enumerate(chunks):
            chunk_id = f"{doc_id}_chunk_{index}"
            
            # Fetch Embedding
            embedding = await get_embedding(chunk_text)
            
            # Create Chunk node andHAS_CHUNK link
            neo4j_client.create_chunk(
                doc_id=doc_id,
                chunk_id=chunk_id,
                text=chunk_text,
                index=index,
                embedding=embedding
            )
            
            # Link modalities to the first chunk
            if index == 0:
                for mod in modalities:
                    neo4j_client.create_modality(
                        doc_id=doc_id,
                        chunk_id=chunk_id,
                        modality_id=mod["id"],
                        modality_type=mod["type"],
                        caption=mod["caption"],
                        file_path=mod["filePath"]
                    )

            # LLM Entity & Relationship Graph Extraction
            graph_data = await extract_graph_from_chunk(chunk_text)
            
            # Save Entities in Neo4j
            for ent in graph_data.get("entities", []):
                try:
                    neo4j_client.create_entity(
                        chunk_id=chunk_id,
                        entity_name=ent["name"],
                        entity_type=ent.get("type", "Concept"),
                        description=ent.get("description", "")
                    )
                except Exception as e:
                    logger.error(f"Neo4j entity save error: {str(e)}")

            # Save Relationships in Neo4j
            for rel in graph_data.get("relationships", []):
                try:
                    neo4j_client.create_relationship(
                        source_name=rel["source"],
                        target_name=rel["target"],
                        rel_type=rel.get("type", "RELATED_TO"),
                        description=rel.get("description", "")
                    )
                except Exception as e:
                    logger.error(f"Neo4j relationship save error: {str(e)}")

        logger.info(f"RAG-Anything ingestion and Neo4j graph mapping complete for {filename}!")
        update_ingestion_job(
            doc_id,
            status="completed",
            stage="completed",
            message="Successfully synchronized structural Knowledge Graph in Neo4j."
        )

    except Exception as err:
        logger.error(f"Error during RAG-Anything pipeline execution: {str(err)}")
        import traceback
        logger.error(traceback.format_exc())
        update_ingestion_job(
            doc_id,
            status="failed",
            stage="failed",
            message=f"Ingestion failed: {str(err)}"
        )

@app.post("/ingest")
async def ingest_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    embedding_model: str = Form(default="openai/text-embedding-3-large")
):
    try:
        content = await file.read()
        file_hash = get_file_hash(content)
        
        filename = file.filename
        file_ext = filename.split(".")[-1].lower() if "." in filename else "txt"
        
        file_path = os.path.join(UPLOAD_DIR, f"{file_hash}.{file_ext}")
        with open(file_path, "wb") as buffer:
            buffer.write(content)

        doc_id = file_hash
        update_ingestion_job(
            doc_id,
            document_id=doc_id,
            filename=filename,
            type=file_ext,
            status="processing",
            stage="queued",
            message="File received. Queued for background ingestion."
        )

        background_tasks.add_task(
            process_file_ingestion,
            file_path=file_path,
            filename=filename,
            doc_type=file_ext,
            doc_id=doc_id,
            embedding_model=embedding_model
        )

        return {
            "success": True,
            "document_id": doc_id,
            "filename": filename,
            "type": file_ext,
            "status": "processing",
            "message": "File received. RAG-Anything parser and Neo4j Graph sync scheduled."
        }

    except Exception as e:
        logger.error(f"Ingestion API error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Ingestion Error: {str(e)}")

@app.get("/ingest/{doc_id}/status")
async def get_ingest_status(doc_id: str):
    job = ingestion_jobs.get(doc_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"No ingestion job found for document {doc_id}")
    return job

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8001, reload=True)
