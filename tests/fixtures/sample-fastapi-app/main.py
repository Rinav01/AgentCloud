import os

from fastapi import FastAPI

app = FastAPI(title="AgentCloud sample app")


@app.get("/")
def root():
    return {"status": "ok", "greeting": os.getenv("GREETING", "hello from AgentCloud")}


@app.get("/healthz")
def healthz():
    return {"status": "ok"}
