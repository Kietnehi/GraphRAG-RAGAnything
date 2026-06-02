import os
import tempfile
import logging
from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from groq import Groq
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("speech-service")

app = FastAPI(title="Speech Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SUPPORTED_SPEECH_MODELS = [
    "whisper-large-v3",
    "whisper-large-v3-turbo"
]

@app.get("/health")
def health():
    return {
        "status": "healthy",
        "groq_configured": bool(os.getenv("GROQ_API_KEY"))
    }

@app.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(default="whisper-large-v3")
):
    if model not in SUPPORTED_SPEECH_MODELS:
        raise HTTPException(
            status_code=400, 
            detail=f"Unsupported model: {model}. Supported models: {SUPPORTED_SPEECH_MODELS}"
        )

    groq_api_key = os.getenv("GROQ_API_KEY")
    if not groq_api_key:
        raise HTTPException(
            status_code=500, 
            detail="GROQ_API_KEY is not configured in environment variables"
        )

    try:
        suffix = os.path.splitext(file.filename or "")[1] or ".webm"
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as buffer:
            content = await file.read()
            buffer.write(content)
            temp_file_path = buffer.name

        logger.info(f"Transcribing {file.filename} using {model}")
        
        client = Groq(api_key=groq_api_key)
        
        with open(temp_file_path, "rb") as audio_file:
            transcription = client.audio.transcriptions.create(
                file=(temp_file_path, audio_file.read()),
                model=model,
                temperature=0.0,
                response_format="verbose_json",
            )
        
        # Cleanup
        if os.path.exists(temp_file_path):
            os.remove(temp_file_path)

        return {
            "text": transcription.text,
            "language": getattr(transcription, "language", "unknown"),
            "duration": getattr(transcription, "duration", 0.0)
        }

    except Exception as e:
        logger.error(f"Error in transcription: {str(e)}")
        if 'temp_file_path' in locals() and os.path.exists(temp_file_path):
            os.remove(temp_file_path)
        raise HTTPException(status_code=500, detail=f"Speech Recognition Error: {str(e)}")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8004, reload=True)
