FROM python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt .
# extensões do DuckDB na imagem: a API não baixa nada ao subir
RUN pip install --no-cache-dir -r requirements.txt \
 && python -c "import duckdb; duckdb.sql('INSTALL spatial; INSTALL httpfs')"
COPY backend/app.py backend/dados.py ./
ENV CAR_DADOS=https://juliano-sabio.github.io/inovacar-dpg
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app:criar_app --factory --host 0.0.0.0 --port ${PORT:-8000}"]
