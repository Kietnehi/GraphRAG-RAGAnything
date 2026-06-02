import os
import json
import logging
import asyncio
from fastapi import FastAPI, HTTPException, Depends
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import List, Dict, Any, Optional
from openai import OpenAI
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("llm-service")

app = FastAPI(title="LLM Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Supported providers and models
PROVIDERS = {
    "openrouter": {
        "name": "OpenRouter",
        "models": [
            "openai/gpt-4o-mini",
            "openai/gpt-4o",
            "google/gemini-2.5-flash",
            "meta-llama/llama-3-8b-instruct:free",
        ],
        "default": "openai/gpt-4o-mini"
    },
    "gemini": {
        "name": "Google Gemini",
        "models": [
            "gemini-3.5-flash",
            "gemini-2.5-flash",
            "gemini-2.5-pro",
            "gemini-3.1-flash-lite-preview"
        ],
        "default": "gemini-3.5-flash"
    }
}

# Request/Response schemas
class GenerateRequest(BaseModel):
    prompt: str
    system_prompt: Optional[str] = "You are a helpful and expert AI assistant."
    provider: str = Field(default="openrouter")
    model: str = Field(default="openai/gpt-4o-mini")
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    max_tokens: Optional[int] = Field(default=1024)

class EmbedRequest(BaseModel):
    texts: List[str]
    model: str = Field(default="openai/text-embedding-3-large")

# Clients initialization helpers
def get_openrouter_client():
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENROUTER_API_KEY is not configured in .env")
    return OpenAI(
        base_url="https://openrouter.ai/api/v1",
        api_key=api_key,
        default_headers={
            "HTTP-Referer": "http://localhost:3000",
            "X-OpenRouter-Title": "Multimodal GraphRAG Chatbot",
        }
    )

def get_gemini_client():
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured in .env")
    # google-genai client auto-reads GEMINI_API_KEY if key not passed
    return genai.Client(api_key=api_key)

@app.get("/health")
def health():
    return {
        "status": "healthy",
        "openrouter_configured": bool(os.getenv("OPENROUTER_API_KEY")),
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY"))
    }

@app.get("/providers")
def get_providers():
    return PROVIDERS

@app.get("/models")
def get_models():
    return {p: info["models"] for p, info in PROVIDERS.items()}

@app.post("/generate")
async def generate(req: GenerateRequest):
    provider = req.provider.lower()
    if provider not in PROVIDERS:
        raise HTTPException(status_code=400, detail=f"Unsupported provider: {req.provider}")

    try:
        if provider == "openrouter":
            client = get_openrouter_client()
            messages = []
            if req.system_prompt:
                messages.append({"role": "system", "content": req.system_prompt})
            messages.append({"role": "user", "content": req.prompt})
            
            completion = client.chat.completions.create(
                model=req.model,
                messages=messages,
                temperature=req.temperature,
                max_tokens=req.max_tokens,
            )
            return {"text": completion.choices[0].message.content}

        elif provider == "gemini":
            client = get_gemini_client()
            config = types.GenerateContentConfig(
                temperature=req.temperature,
                max_output_tokens=req.max_tokens,
                system_instruction=req.system_prompt
            )
            response = client.models.generate_content(
                model=req.model,
                contents=req.prompt,
                config=config
            )
            return {"text": response.text}

    except Exception as e:
        logger.error(f"Error in generate: {str(e)}")
        raise HTTPException(status_code=500, detail=f"LLM Error: {str(e)}")

@app.post("/stream")
async def stream(req: GenerateRequest):
    provider = req.provider.lower()
    if provider not in PROVIDERS:
        raise HTTPException(status_code=400, detail=f"Unsupported provider: {req.provider}")

    async def event_generator():
        try:
            if provider == "openrouter":
                client = get_openrouter_client()
                messages = []
                if req.system_prompt:
                    messages.append({"role": "system", "content": req.system_prompt})
                messages.append({"role": "user", "content": req.prompt})

                # Call standard completions.create with stream=True
                response = client.chat.completions.create(
                    model=req.model,
                    messages=messages,
                    temperature=req.temperature,
                    max_tokens=req.max_tokens,
                    stream=True
                )
                for chunk in response:
                    if chunk.choices and chunk.choices[0].delta.content:
                        text = chunk.choices[0].delta.content
                        yield f"data: {json.dumps({'text': text})}\n\n"
                        await asyncio.sleep(0.01)

            elif provider == "gemini":
                client = get_gemini_client()
                config = types.GenerateContentConfig(
                    temperature=req.temperature,
                    max_output_tokens=req.max_tokens,
                    system_instruction=req.system_prompt
                )
                # Call generate_content_stream
                response = client.models.generate_content_stream(
                    model=req.model,
                    contents=req.prompt,
                    config=config
                )
                for chunk in response:
                    if chunk.text:
                        yield f"data: {json.dumps({'text': chunk.text})}\n\n"
                        await asyncio.sleep(0.01)

            yield "data: [DONE]\n\n"
        except Exception as e:
            logger.error(f"Error in stream: {str(e)}")
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")

@app.post("/embed")
async def embed(req: EmbedRequest):
    model_name = req.model.lower()
    
    # 1. If Gemini Embedding Model is requested
    if "gemini-embedding" in model_name:
        try:
            client = get_gemini_client()
            
            # Per gemini-embedding.md, we wrap each input string inside a types.Content object 
            # to retrieve separate individual embeddings for each entry in a single batch request
            contents_list = [
                types.Content(parts=[types.Part.from_text(text=text)])
                for text in req.texts
            ]
            
            # We also support optional parameters like output_dimensionality if desired, 
            # but by default it outputs the perfect 3072 dimensions, matching Neo4j Vector index.
            response = client.models.embed_content(
                model=req.model,
                contents=contents_list
            )
            
            # Extract the float values from embeddings
            embeddings = [emb.values for emb in response.embeddings]
            return {"embeddings": embeddings}
            
        except Exception as gemini_err:
            logger.error(f"Gemini embedding generation failed: {str(gemini_err)}")
            raise HTTPException(status_code=500, detail=f"Gemini Embedding Error: {str(gemini_err)}")

    # 2. Else: Default to OpenRouter / OpenAI embeddings
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        api_key = os.getenv("GEMINI_API_KEY") # Fallback to gemini api key if needed
        if not api_key:
            raise HTTPException(status_code=500, detail="API key is not configured in .env")

    try:
        client = OpenAI(
            base_url="https://openrouter.ai/api/v1",
            api_key=api_key
        )
        
        response = client.embeddings.create(
            model=req.model,
            input=req.texts,
            encoding_format="float"
        )
        
        embeddings = [data.embedding for data in response.data]
        return {"embeddings": embeddings}
        
    except Exception as e:
        logger.error(f"OpenRouter embedding generation failed: {str(e)}")
        # Try a quick fallback to Gemini embed-001 if we have key
        try:
            gemini_key = os.getenv("GEMINI_API_KEY")
            if gemini_key:
                client = genai.Client(api_key=gemini_key)
                contents_list = [types.Content(parts=[types.Part.from_text(text=t)]) for t in req.texts]
                response = client.models.embed_content(
                    model="gemini-embedding-2",
                    contents=contents_list
                )
                return {"embeddings": [emb.values for emb in response.embeddings]}
        except Exception as fallback_err:
            logger.error(f"Gemini fallback embed failed: {str(fallback_err)}")
            
        raise HTTPException(status_code=500, detail=f"Embedding Error: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8003, reload=True)
