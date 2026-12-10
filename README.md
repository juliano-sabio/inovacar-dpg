# CAR em arquivos abertos

Protótipo para o **InovaCAR, Ciclo 1, Desafio 3**: ampliar e simplificar o acesso aos dados do
Cadastro Ambiental Rural com agilidade, transparência, alta disponibilidade, sem burocracia e com
pouco processamento no sistema de origem.

A ideia é **não pôr servidor no caminho da consulta**:
1. Uma vez por semana, um coletor lê a camada pública do Sicar.
2. Ele publica a base como arquivos abertos (GeoParquet e PMTiles) num CDN.
3. O navegador consulta esses arquivos direto, com DuckDB-WASM, baixando só os trechos de que precisa.

Cada coleta fica guardada, e isso cria um **histórico** que a camada pública não tem: o que mudou
e quando.

| | Endereço |
|---|---|
| Portal | https://juliano-sabio.github.io/inovacar-dpg/ |
| Arquivos e dicionário | https://juliano-sabio.github.io/inovacar-dpg/dados.html |
| API (OpenAPI) | https://inovacar-api.onrender.com/docs |
| Fotografias semanais | https://github.com/juliano-sabio/inovacar-dpg/releases |

O piloto cobre **Roraima**: 30.380 imóveis na fotografia de 08/12/2026.

## O que dá para fazer

**No portal, sem login, sem captcha e sem formulário:**
- **Mapa:** mostra todos os imóveis, coloridos por status.
- **Busca e filtros:** busca por código CAR, mais filtros por município, status, condição, faixa de
  área e "mudou desde".
- **Ficha do imóvel:** traz o perímetro exato, as sobreposições com área e o histórico de mudanças.
  Cada ficha tem um link próprio, que pode ser compartilhado.
- **Exportação com 1 clique:** baixa o resultado filtrado em CSV, GeoJSON ou Parquet, gerado no
  próprio navegador.
- **Estatísticas:** números por UF e por município (status, condição, área, sobreposições).
- **Verificação em lote:** cole até 1.000 códigos CAR e confira status, condição, sobreposições e
  última mudança de cada um. É o caso de uso de bancos no crédito rural.
- **O que mudou:** linha do tempo das mudanças entre fotografias.
- **Dicionário de dados:** inclui as divergências encontradas na fonte, publicadas como vieram, sem
  correção silenciosa.

**Na API** (FastAPI, paginada, com ETag e `Cache-Control`):

```bash
API=https://inovacar-api.onrender.com
curl "$API/imoveis?municipio=1400407&status=AT&limite=10"          # lista paginada
curl "$API/imoveis?municipio=1400407&formato=csv" -o normandia.csv  # exporta o recorte (csv|geojson|parquet)
curl "$API/imoveis/RR-1400407-00060358439A4F148F68D5DDD93E67DE"     # um imóvel, com sobreposições e mudanças
curl -X POST "$API/verificacao" -H "Content-Type: application/json" \
     -d '{"codigos": ["RR-1400407-00060358439A4F148F68D5DDD93E67DE"]}' # lote de até 1.000 códigos
curl "$API/estatisticas/1400407"                                     # agregados do município
curl "$API/mudancas?desde=2026-12-01"                                # mudanças desde uma data
```

O plano gratuito do Render desliga a API depois de 15 minutos sem uso. A primeira chamada depois disso
leva cerca de 17 s (medido em 08/12/2026). O portal não depende da API.

**Direto nos arquivos, com qualquer ferramenta que leia Parquet.** Exemplo com DuckDB:

```sql
INSTALL httpfs; LOAD httpfs;
SELECT status_imovel, count(*) AS imoveis
FROM 'https://juliano-sabio.github.io/inovacar-dpg/rr/imoveis.parquet'
WHERE cod_municipio_ibge = 1400407
GROUP BY 1;
```

## Como funciona

```
WFS público do Sicar ──1x/semana──> coletor ──> fotografia_<uf>_<data>.parquet (GitHub Release)
                                                        │
                                      build: GeoParquet ordenado (Hilbert) + bbox,
                                      sobreposições, mudanças entre fotografias,
                                      PMTiles, dicionário, manifesto
                                                        │
                                          pacote estático (GitHub Pages / CDN)
                                           │                              │
                        navegador: DuckDB-WASM + MapLibre       API fina: FastAPI + DuckDB
                        (HTTP Range, sem servidor)              (sem banco próprio)
```

| Parte | Pasta | O que faz |
|---|---|---|
| Coletor | `data-pipeline/coletar.py` | Pagina o WFS com pausa entre chamadas. Para no primeiro 403/429 e nunca publica fotografia parcial. |
| Build | `data-pipeline/build.py` | Gera `imoveis.parquet` (GeoParquet 1.1 com bbox), `sobreposicoes.parquet`, `mudancas.parquet`, `imoveis.pmtiles`, `dicionario.json`, `manifesto.json` e `dados.html`. |
| Publicação | `.github/workflows/` | `coletar.yml` roda toda segunda-feira e grava a fotografia como Release. `publicar.yml` refaz o pacote com todas as fotografias, gera o portal e publica no Pages. |
| API | `backend/` | Lê o mesmo pacote estático e recarrega quando o manifesto muda. |
| Portal | `frontend/` | Vite + React + MapLibre + DuckDB-WASM. Os arquivos levam o hash da versão na URL, para o cache não misturar versões. |

**Por que escala:** a consulta não passa por nenhum servidor nosso. O custo por usuário a mais é o de um
CDN servindo arquivos. Para a escala nacional, o mesmo pacote vai para um bucket S3 ou R2, um
arquivo por UF. O Sicar recebe uma leitura por semana, não uma por consulta.

## Rodar localmente

Com Docker, a partir da amostra real de Roraima em `sample-data/` (210 imóveis):

```bash
docker compose up --build
# portal: http://localhost:8080   API: http://localhost:8000/docs
```

Sem Docker (Python 3.12 e Node 24):

```bash
python -m venv .venv && .venv/bin/pip install -r data-pipeline/requirements.txt -r backend/requirements.txt
.venv/bin/python data-pipeline/build.py --fotografias sample-data --saida publico   # --tiles precisa de Docker ou tippecanoe
cd frontend && npm ci && npm run dev                                               # portal lê ../publico
cd backend && CAR_DADOS=../publico ../.venv/bin/uvicorn app:criar_app --factory --port 8000
```

Para coletar uma UF do Sicar: `python data-pipeline/coletar.py --uf rr`.

## Testes

```bash
cd data-pipeline && ../.venv/bin/python -m pytest   # coletor e build
cd backend && ../.venv/bin/python -m pytest         # um teste por endpoint, sobre a amostra real
cd frontend && npm test                             # SQL do portal no DuckDB-WASM, contra a amostra
```

## Limites conhecidos

- Só Roraima no piloto. As outras UFs usam o mesmo código; falta só coletar.
- As camadas temáticas (APP, Reserva Legal, vegetação nativa) existem em outro WFS do Sicar e ficaram
  fora do piloto.
- O histórico começa em 08/12/2026, a primeira fotografia.
- A fonte tem divergências: geometrias inválidas, código com município diferente do informado, área
  declarada diferente da calculada. O build não as esconde. Elas estão contadas em `dicionario.json`
  e na página de dados.

## Licença

[MIT](LICENSE). Código e pacote de dados abertos, sem dependência de software pago no núcleo.
