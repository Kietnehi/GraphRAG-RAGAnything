import os
import logging
from typing import Optional
from neo4j import GraphDatabase


logger = logging.getLogger("neo4j-client")

class Neo4jClient:
    def __init__(self):
        self.uri = os.getenv("NEO4J_URI", "bolt://neo4j:7687")
        self.username = os.getenv("NEO4J_USERNAME", "neo4j")
        self.password = os.getenv("NEO4J_PASSWORD", "password123")
        self.driver = None
        try:
            self.driver = GraphDatabase.driver(self.uri, auth=(self.username, self.password))
            self.driver.verify_connectivity()
            logger.info("Successfully connected to Neo4j database")
        except Exception as e:
            logger.error(f"Failed to connect to Neo4j: {str(e)}")

    def close(self):
        if self.driver:
            self.driver.close()
            logger.info("Closed Neo4j driver connection")

    def initialize_database(self):
        """Creates unique constraints and vector indices in Neo4j"""
        if not self.driver:
            logger.error("No Neo4j driver available for initialization")
            return False
            
        with self.driver.session() as session:
            try:
                # 1. Unique Constraints
                session.run("CREATE CONSTRAINT unique_doc_id IF NOT EXISTS FOR (d:Document) REQUIRE d.id IS UNIQUE")
                session.run("CREATE CONSTRAINT unique_chunk_id IF NOT EXISTS FOR (c:Chunk) REQUIRE c.id IS UNIQUE")
                session.run("CREATE CONSTRAINT unique_entity_name IF NOT EXISTS FOR (e:Entity) REQUIRE e.id IS UNIQUE")
                session.run("CREATE CONSTRAINT unique_modality_id IF NOT EXISTS FOR (m:ModalityMetadata) REQUIRE m.id IS UNIQUE")
                logger.info("Created Neo4j Constraints.")
                
                # 2. Vector index for Chunks on embedding (dimensions = 3072, cosine similarity)
                # Neo4j 5 syntax for vector index creation
                session.run("""
                CREATE VECTOR INDEX chunk_embeddings IF NOT EXISTS
                FOR (c:Chunk) ON (c.embedding)
                OPTIONS {indexConfig: {
                  `vector.dimensions`: 3072,
                  `vector.similarity_function`: 'cosine'
                }}
                """)
                logger.info("Created Neo4j Vector Index (chunk_embeddings) on dimension 3072.")
                return True
            except Exception as e:
                logger.error(f"Error initializing Neo4j database constraints/indices: {str(e)}")
                return False

    def create_document(self, doc_id: str, name: str, path: str, doc_type: str):
        query = """
        MERGE (d:Document {id: $doc_id})
        ON CREATE SET d.name = $name, d.path = $path, d.type = $doc_type, d.createdAt = timestamp()
        ON MATCH SET d.name = $name, d.path = $path, d.type = $doc_type
        RETURN d
        """
        with self.driver.session() as session:
            session.run(query, doc_id=doc_id, name=name, path=path, doc_type=doc_type)

    def create_chunk(self, doc_id: str, chunk_id: str, text: str, index: int, embedding: list):
        query = """
        MATCH (d:Document {id: $doc_id})
        MERGE (c:Chunk {id: $chunk_id})
        ON CREATE SET c.text = $text, c.index = $index, c.embedding = $embedding
        ON MATCH SET c.text = $text, c.embedding = $embedding
        MERGE (d)-[:HAS_CHUNK]->(c)
        RETURN c
        """
        with self.driver.session() as session:
            session.run(query, doc_id=doc_id, chunk_id=chunk_id, text=text, index=index, embedding=embedding)

    def create_entity(self, chunk_id: str, entity_name: str, entity_type: str, description: str):
        # Entity id is capitalized entity_name for uniqueness
        entity_id = entity_name.strip().upper()
        query = """
        MATCH (c:Chunk {id: $chunk_id})
        MERGE (e:Entity {id: $entity_id})
        ON CREATE SET e.name = $entity_name, e.type = $entity_type, e.description = $description
        ON MATCH SET e.description = $description
        MERGE (c)-[:MENTIONS]->(e)
        RETURN e
        """
        with self.driver.session() as session:
            session.run(query, chunk_id=chunk_id, entity_id=entity_id, entity_name=entity_name, entity_type=entity_type, description=description)

    def create_relationship(self, source_name: str, target_name: str, rel_type: str, description: str):
        source_id = source_name.strip().upper()
        target_id = target_name.strip().upper()
        # Avoid creating relationships with self
        if source_id == target_id:
            return

        # Dynamically inject relationship type safely in Cypher using standard Neo4j design:
        # Since relation type cannot be parameterized directly in standard Cypher, we sanitize and build it.
        sanitized_rel_type = "".join(char for char in rel_type if char.isalnum() or char == "_").upper()
        if not sanitized_rel_type:
            sanitized_rel_type = "RELATED_TO"

        query = f"""
        MATCH (s:Entity {{id: $source_id}})
        MATCH (t:Entity {{id: $target_id}})
        MERGE (s)-[r:{sanitized_rel_type}]->(t)
        ON CREATE SET r.description = $description
        ON MATCH SET r.description = $description
        RETURN r
        """
        with self.driver.session() as session:
            session.run(query, source_id=source_id, target_id=target_id, description=description)

    def create_modality(self, doc_id: str, chunk_id: Optional[str], modality_id: str, modality_type: str, caption: str, file_path: str):
        query = """
        MATCH (d:Document {id: $doc_id})
        MERGE (m:ModalityMetadata {id: $modality_id})
        ON CREATE SET m.type = $modality_type, m.caption = $caption, m.filePath = $file_path
        ON MATCH SET m.caption = $caption, m.filePath = $file_path
        MERGE (d)-[:HAS_MODALITY]->(m)
        WITH m
        OPTIONAL MATCH (c:Chunk {id: $chunk_id})
        FOREACH (x IN CASE WHEN c IS NOT NULL THEN [c] ELSE [] END |
            MERGE (x)-[:HAS_MODALITY]->(m)
        )
        RETURN m
        """
        with self.driver.session() as session:
            session.run(query, doc_id=doc_id, chunk_id=chunk_id, modality_id=modality_id, modality_type=modality_type, caption=caption, file_path=file_path)
