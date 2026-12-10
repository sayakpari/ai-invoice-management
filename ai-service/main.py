"""Entry point.  Dev:  uv run uvicorn main:app --reload --port 8000
             Prod: uvicorn main:app --host 0.0.0.0 --port $PORT"""
import logging

from app.api.app import create_app

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

app = create_app()
