from fastapi import FastAPI
from .models import Note
import openai

app = FastAPI()


@app.get("/notes")
def list_notes():
    return [Note("hello")]
