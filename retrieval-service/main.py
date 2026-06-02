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
    document_ids: Optional[List[str]] = Field(default=None)

class GraphRequest(BaseModel):
    document_ids: Optional[List[str]] = Field(default=None)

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

    def vector_search(self, query_embedding: List[float], top_k: int, document_ids: Optional[List[str]] = None) -> List[Dict[str, Any]]:
        if not self.driver:
            return []
        
        # Cypher vector search with optional document filter
        if document_ids:
            query = """
            CALL db.index.vector.queryNodes('chunk_embeddings', $top_k, $query_embedding)
            YIELD node, score
            MATCH (d:Document)-[:HAS_CHUNK]->(node)
            WHERE d.id IN $document_ids
            RETURN node.id AS id, node.text AS text, score
            """
            params = {"top_k": top_k, "query_embedding": query_embedding, "document_ids": document_ids}
        else:
            query = """
            CALL db.index.vector.queryNodes('chunk_embeddings', $top_k, $query_embedding)
            YIELD node, score
            RETURN node.id AS id, node.text AS text, score
            """
            params = {"top_k": top_k, "query_embedding": query_embedding}
            
        chunks = []
        with self.driver.session() as session:
            try:
                result = session.run(query, **params)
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

    def list_documents(self) -> List[Dict[str, Any]]:
        if not self.driver:
            return []
        query = """
        MATCH (d:Document)
        RETURN d.id AS id, d.name AS name, d.type AS type, d.path AS path, d.createdAt AS createdAt
        ORDER BY d.createdAt DESC
        """
        documents = []
        with self.driver.session() as session:
            try:
                result = session.run(query)
                for record in result:
                    documents.append({
                        "id": record["id"],
                        "name": record["name"],
                        "type": record["type"],
                        "path": record["path"],
                        "createdAt": record["createdAt"]
                    })
            except Exception as e:
                logger.error(f"Failed to list documents: {str(e)}")
        return documents

    def delete_document(self, doc_id: str) -> bool:
        if not self.driver:
            return False
        query1 = """
        MATCH (d:Document {id: $doc_id})
        OPTIONAL MATCH (d)-[:HAS_CHUNK]->(c:Chunk)
        OPTIONAL MATCH (d)-[:HAS_MODALITY]->(m:ModalityMetadata)
        DETACH DELETE d, c, m
        """
        query2 = """
        MATCH (e:Entity)
        WHERE NOT EXISTS((:Chunk)-[:MENTIONS]->(e))
        DETACH DELETE e
        """
        with self.driver.session() as session:
            try:
                session.run(query1, doc_id=doc_id)
                session.run(query2)
                logger.info(f"Successfully deleted document {doc_id} and cleaned up orphan nodes.")
                return True
            except Exception as e:
                logger.error(f"Failed to delete document {doc_id}: {str(e)}")
                return False

    def fetch_full_graph(self, document_ids: Optional[List[str]] = None) -> Dict[str, Any]:
        if not self.driver:
            return {"chunks": [], "entities": [], "relationships": [], "modalities": []}
            
        # If document_ids is None/empty, fetch all documents' IDs
        if not document_ids:
            docs = self.list_documents()
            document_ids = [d["id"] for d in docs]
            
        if not document_ids:
            return {"chunks": [], "entities": [], "relationships": [], "modalities": []}
            
        chunks_query = """
        MATCH (d:Document)-[:HAS_CHUNK]->(c:Chunk)
        WHERE d.id IN $document_ids
        RETURN c.id AS id, c.text AS text
        """
        
        entities_query = """
        MATCH (d:Document)-[:HAS_CHUNK]->(c:Chunk)-[:MENTIONS]->(e:Entity)
        WHERE d.id IN $document_ids
        RETURN DISTINCT e.id AS id, e.name AS name, e.type AS type, e.description AS description
        """
        
        relationships_query = """
        MATCH (d:Document)-[:HAS_CHUNK]->(c:Chunk)-[:MENTIONS]->(e1:Entity)
        WHERE d.id IN $document_ids
        MATCH (e1)-[r]->(e2:Entity)
        MATCH (d2:Document)-[:HAS_CHUNK]->(c2:Chunk)-[:MENTIONS]->(e2)
        WHERE d2.id IN $document_ids
        RETURN DISTINCT e1.name AS source, e2.name AS target, type(r) AS type, r.description AS description
        """
        
        modalities_query = """
        MATCH (d:Document)-[:HAS_MODALITY]->(m:ModalityMetadata)
        WHERE d.id IN $document_ids
        RETURN DISTINCT m.id AS id, m.type AS type, m.caption AS caption, m.filePath AS filePath
        """
        
        chunks = []
        entities = []
        relationships = []
        modalities = []
        
        with self.driver.session() as session:
            try:
                c_res = session.run(chunks_query, document_ids=document_ids)
                for record in c_res:
                    chunks.append({"id": record["id"], "text": record["text"]})
                    
                e_res = session.run(entities_query, document_ids=document_ids)
                for record in e_res:
                    entities.append({
                        "id": record["id"],
                        "name": record["name"],
                        "type": record["type"],
                        "description": record["description"]
                    })
                    
                r_res = session.run(relationships_query, document_ids=document_ids)
                for record in r_res:
                    relationships.append({
                        "source": record["source"],
                        "target": record["target"],
                        "type": record["type"],
                        "description": record["description"]
                    })
                    
                m_res = session.run(modalities_query, document_ids=document_ids)
                for record in m_res:
                    modalities.append({
                        "id": record["id"],
                        "type": record["type"],
                        "caption": record["caption"],
                        "filePath": record["filePath"]
                    })
            except Exception as e:
                logger.error(f"Failed to fetch full graph: {str(e)}")
                
        return {
            "chunks": chunks,
            "entities": entities,
            "relationships": relationships,
            "modalities": modalities
        }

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

@app.get("/documents")
def list_documents():
    try:
        return searcher.list_documents()
    except Exception as e:
        logger.error(f"Error listing documents: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/documents/{doc_id}")
def delete_document(doc_id: str):
    try:
        success = searcher.delete_document(doc_id)
        if not success:
            raise HTTPException(status_code=500, detail="Failed to delete document from database")
        return {"status": "success", "message": f"Document {doc_id} and its associated entities/chunks deleted successfully."}
    except Exception as e:
        logger.error(f"Error deleting document {doc_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/graph")
def get_graph(req: GraphRequest):
    try:
        return searcher.fetch_full_graph(req.document_ids)
    except Exception as e:
        logger.error(f"Error fetching full graph: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/retrieve", response_model=RetrieveResponse)
async def retrieve(req: RetrieveRequest):
    try:
        logger.info(f"Retrieving for query: '{req.query}' using top_k={req.top_k}, document_ids={req.document_ids}")
        
        # 1. Fetch Query Vector from LLM Embed API
        embedding = await get_query_embedding(req.query, req.embedding_model)

        # 2. Perform Neo4j Vector Search with optional document filter
        chunks = searcher.vector_search(embedding, req.top_k, req.document_ids)
        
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
