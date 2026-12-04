# SPEC.md — Protótipo InovaCAR (Ciclo 1 — Desafio 3)

## 1. Contexto e Objetivo do Edital
Estamos desenvolvendo um protótipo funcional em **código aberto** para o **InovaCAR (Ciclo 1 - Edital nº 299/2026)**, focado exclusivamente no **Desafio 3**:
> *"Como podemos ampliar e simplificar o acesso aos dados do CAR, disponibilizando um conjunto mais abrangente de informações de forma ágil, transparente e intuitiva, com alta disponibilidade, requisitos burocráticos mínimos e baixo processamento operacional para o sistema?"*

- **Prazo final de entrega:** 22/01/2027 (protótipo funcional online/local demonstrável em vídeo de até 3 minutos + repositório aberto reproduzível).
- **Critérios de maior peso:** Aderência ao desafio (Peso 2) e Capacidade de desenvolvimento (Peso 2), seguidos de Criatividade/inovação, Potencial de escala e Viabilidade financeira (Peso 1).
- **Conceito central:** Bem Público Digital (DPG) — código aberto (MIT ou Apache 2.0), replicável, modular, sem dependência de software proprietário pago no núcleo.

---

## 2. Requisitos Obrigatórios e Arquiteturais

### 2.1. Requisitos Funcionais
1. **Acesso sem burocracia (Zero-Friction):** consulta pública imediata via Web e API aberta, sem login, sem CAPTCHA, sem formulários complexos para dados públicos do CAR.
2. **Conjunto abrangente de informações do CAR:** metadados e camadas do imóvel rural (código CAR, município, UF, área total, status, APP, Reserva Legal, área consolidada, remanescente de vegetação nativa, sobreposições).
3. **Interface Web intuitiva e responsiva (PC e mobile):**
   - Mapa vetorial interativo de alta velocidade.
   - Busca instantânea por código do CAR, município ou filtro combinado (status, faixa de área, tipo de camada).
   - Painel de transparência com estatísticas agregadas por município/UF.
   - Exportação com 1 clique em `CSV`, `GeoJSON` e `Parquet`.
4. **API aberta e documentada:** endpoints REST paginados (tabular e geoespacial) com OpenAPI/Swagger.

### 2.2. Requisitos Não-Funcionais
1. **Alta disponibilidade e acesso simultâneo** — separar leitura massiva/estática de consulta dinâmica leve:
   - **Camadas de mapa estáticas (`PMTiles`)** servidas direto ao front (MapLibre GL), sem processamento por tile no back-end.
   - **`GeoParquet` particionado por UF/município**, leitura colunar seletiva via **DuckDB**.
   - **Cache** em memória/HTTP (ETag / Cache-Control) para filtros e agregações repetidas.
   - **Paginação e limites** obrigatórios em listagens e exportações.
2. **Baixo processamento operacional:** rodar em camadas gratuitas/econômicas de nuvem e localmente via `docker-compose`. Incluir script de **benchmark / teste de carga** medindo p50/p95, RAM/CPU e requisições concorrentes.

---

## 3. Stack Sugerida (100% Open Source)
- **ETL:** Python (`geopandas`, `duckdb`, `pyarrow`, `tippecanoe` ou equivalente para PMTiles).
- **Back-end:** Python (`FastAPI` + `DuckDB`) ou Node/TS (`Fastify`/`Hono` + `DuckDB`), stateless, cache LRU/HTTP, OpenAPI.
- **Front-end:** React / Next.js + TypeScript + Tailwind + `MapLibre GL JS` (protocolo `pmtiles`).
- **Infra:** Docker + `docker-compose.yml` + seed de amostra (ex.: recorte de Roraima).

---

## 4. Estrutura de Pastas
```text
inovacar-dpg/
├── data-pipeline/       # ETL: limpeza, GeoParquet, PMTiles
├── sample-data/         # Dataset de exemplo para testes rápidos
├── backend/             # API REST (DuckDB + cache + paginação + exportação)
├── frontend/            # Portal Web + mapa MapLibre + painel de transparência
├── benchmarks/          # Testes de carga e métricas (CPU/RAM/latência)
├── docker-compose.yml
├── LICENSE
└── README.md
```

## 5. Instruções de Trabalho
- Confirmar a stack exata antes de gerar os arquivos base.
- Começar pelo `data-pipeline` e um dataset de amostra (mock realista compatível com o esquema do SICAR até conectarmos o recorte real).
- Módulos pequenos e testáveis; zero dependências proprietárias pagas; queries DuckDB com projeção de colunas e filter pushdown; front acessível em desktop e mobile.
- Testes automatizados e script de benchmark de concorrência desde o início.
