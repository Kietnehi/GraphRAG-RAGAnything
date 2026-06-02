import os
import logging
from typing import List, Dict, Any, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import httpx
from neo4j import GraphDatabase
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("retrieval-service")

app = FastAPI(title="Retrieval Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

LLM_SERVICE_URL = os.getenv("LLM_SERVICE_URL", "http://llm-service:8003")

# Neo4j details
NEO4J_URI = os.getenv("NEO4J_URI", "bolt://neo4j:7687")
NEO4J_USERNAME = os.getenv("NEO4J_USERNAME", "neo4j")
NEO4J_PASSWORD = os.getenv("NEO4J_PASSWORD", "password123")

class RetrieveRequest(BaseModel):
    query: str
    top_k: int = Field(default=5, ge=1, le=20)
    embedding_model: str = Field(default="openai/text-embedding-3-large")

class RetrieveResponse(BaseModel):
    fused_context: str
    chunks: List[Dict[str, Any]]
    entities: List[Dict[str, Any]]
    relationships: List[Dict[str, Any]]
    modalities: List[Dict[str, Any]]

class Neo4jSearcher:
    def __init__(self):
        try:
            self.driver = GraphDatabase.driver(NEO4J_URI, auth=(NEO4J_USERNAME, NEO4J_PASSWORD))
            self.driver.verify_connectivity()
            logger.info("Retrieval connected to Neo4j successfully")
        except Exception as e:
            logger.error(f"Failed to connect to Neo4j in retrieval service: {str(e)}")
            self.driver = None

    def close(self):
        if self.driver:
            self.driver.close()

    def vector_search(self, query_embedding: List[float], top_k: int) -> List[Dict[str, Any]]:
        if not self.driver:
            return []
        
        # Cypher vector search
        query = """
        CALL db.index.vector.queryNodes('chunk_embeddings', $top_k, $query_embedding)
        YIELD node, score
        RETURN node.id AS id, node.text AS text, score
        """
        chunks = []
        with self.driver.session() as session:
            try:
                result = session.run(query, top_k=top_k, query_embedding=query_embedding)
                for record in result:
                    chunks.append({
                        "id": record["id"],
                        "text": record["text"],
                        "score": record["score"]
                    })
            except Exception as e:
                logger.error(f"Neo4j vector search failed: {str(e)}")
        return chunks

    def fetch_graph_elements(self, chunk_ids: List[str]) -> tuple:
        if not self.driver or not chunk_ids:
            return [], []
        
        entities_query = """
        MATCH (c:Chunk) WHERE c.id IN $chunk_ids
        MATCH (c)-[:MENTIONS]->(e:Entity)
        RETURN DISTINCT e.id AS id, e.name AS name, e.type AS type, e.description AS description
        """
        
        relationships_query = """
        MATCH (c:Chunk) WHERE c.id IN $chunk_ids
        MATCH (c)-[:MENTIONS]->(e:Entity)
        MATCH (e)-[r]->(e2:Entity)
        RETURN DISTINCT e.name AS source, e2.name AS target, type(r) AS type, r.description AS description
        """

        entities = []
        relationships = []

        with self.driver.session() as session:
            try:
                # Fetch Entities
                ent_res = session.run(entities_query, chunk_ids=chunk_ids)
                for record in ent_res:
                    entities.append({
                        "id": record["id"],
                        "name": record["name"],
                        "type": record["type"],
                        "description": record["description"]
                    })

                # Fetch Relationships
                rel_res = session.run(relationships_query, chunk_ids=chunk_ids)
                for record in rel_res:
                    relationships.append({
                        "source": record["source"],
                        "target": record["target"],
                        "type": record["type"],
                        "description": record["description"]
                    })
            except Exception as e:
                logger.error(f"Neo4j graph retrieval failed: {str(e)}")

        return entities, relationships

    def fetch_modalities(self, chunk_ids: List[str]) -> List[Dict[str, Any]]:
        if not self.driver or not chunk_ids:
            return []
        
        query = """
        MATCH (c:Chunk) WHERE c.id IN $chunk_ids
        MATCH (c)-[:HAS_MODALITY]->(m:ModalityMetadata)
        RETURN DISTINCT m.id AS id, m.type AS type, m.caption AS caption, m.filePath AS filePath
        """
        
        modalities = []
        with self.driver.session() as session:
            try:
                result = session.run(query, chunk_ids=chunk_ids)
                for record in result:
                    modalities.append({
                        "id": record["id"],
                        "type": record["type"],
                        "caption": record["caption"],
                        "filePath": record["filePath"]
                    })
            except Exception as e:
                logger.error(f"Neo4j modality retrieval failed: {str(e)}")
        return modalities

searcher = Neo4jSearcher()

@app.on_event("shutdown")
def shutdown():
    searcher.close()

@app.get("/health")
def health():
    return {
        "status": "healthy",
        "neo4j_connected": searcher.driver is not None
    }

async def get_query_embedding(query: str, model: str) -> List[float]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(f"{LLM_SERVICE_URL}/embed", json={
                "texts": [query],
                "model": model
            })
            resp.raise_for_status()
            return resp.json()["embeddings"][0]
        except Exception as e:
            logger.error(f"Error calling embed API in retrieval-service: {str(e)}")
            # Fallback mock embedding
            return [0.0] * 3072

@app.post("/retrieve", response_model=RetrieveResponse)
async def retrieve(req: RetrieveRequest):
    try:
        logger.info(f"Retrieving for query: '{req.query}' using top_k={req.top_k}")
        
        # 1. Fetch Query Vector from LLM Embed API
        embedding = await get_query_embedding(req.query, req.embedding_model)

        # 2. Perform Neo4j Vector Search
        chunks = searcher.vector_search(embedding, req.top_k)
        
        chunk_ids = [c["id"] for c in chunks]

        # 3. Perform Neo4j Graph Search (Entities and links around chunks)
        entities, relationships = searcher.fetch_graph_elements(chunk_ids)

        # 4. Fetch associated Modalities (Audio transcripts, visual captures, tables)
        modalities = searcher.fetch_modalities(chunk_ids)

        # 5. Context Fusion: Formulate a structural unified prompt context
        fused_context_parts = []

        if chunks:
            fused_context_parts.append("=== RETRIEVED SEMANTIC CHUNKS (VECTOR SEARCH) ===")
            for idx, c in enumerate(chunks):
                fused_context_parts.append(f"[{idx+1}] (Relevance Score: {c['score']:.4f}):\n{c['text']}\n")

        if entities:
            fused_context_parts.append("=== RETRIEVED KNOWLEDGE GRAPH ENTITIES ===")
            for ent in entities:
                fused_context_parts.append(f"- {ent['name']} ({ent['type']}): {ent['description']}")
            fused_context_parts.append("")

        if relationships:
            fused_context_parts.append("=== RETRIEVED KNOWLEDGE GRAPH RELATIONSHIPS ===")
            for rel in relationships:
                fused_context_parts.append(f"- {rel['source']} --[{rel['type']}]--> {rel['target']} ({rel['description']})")
            fused_context_parts.append("")

        if modalities:
            fused_context_parts.append("=== MULTIMODAL SOURCE METADATA & EXTRACTS ===")
            for mod in modalities:
                fused_context_parts.append(f"- Media Attachment [{mod['type'].upper()}]: '{os.path.basename(mod['filePath'])}'\n  Content/Caption: {mod['caption']}")
            fused_context_parts.append("")

        fused_context = "\n".join(fused_context_parts) if fused_context_parts else "No relevant context found."

        return RetrieveResponse(
            fused_context=fused_context,
            chunks=chunks,
            entities=entities,
            relationships=relationships,
            modalities=modalities
        )

    except Exception as e:
        logger.error(f"Retrieval error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Retrieval failed: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8002, reload=True)
