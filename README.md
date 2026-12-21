# CAR em arquivos abertos

Protótipo para o **InovaCAR, Ciclo 1, Desafio 3**: ampliar e simplificar o acesso aos dados do
Cadastro Ambiental Rural com agilidade, transparência, alta disponibilidade, sem burocracia e com
pouco processamento no sistema de origem.

A ideia é **não pôr servidor no caminho da consulta**:
1. Uma vez por semana, um coletor lê as camadas públicas do Sicar: imóveis, temas ambientais e cadastro.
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

O piloto cobre **Roraima** e **Amapá**: 30.416 imóveis de RR e 17.859 do AP, na
fotografia de 21/12/2026.

## O que dá para fazer

**No portal, sem login, sem captcha e sem formulário:**
- **Mapa:** mostra todos os imóveis, coloridos por status, sobre o mapa de ruas ou sobre imagem de
  satélite, e liga e desliga as camadas de Reserva Legal, APP, vegetação nativa e área consolidada.
- **Busca:** um campo só, que aceita o nome do município (com ou sem acento), parte do código CAR,
  uma coordenada (decimal ou graus/minutos/segundos) ou um link do Google Maps ou do OpenStreetMap.
  Para coordenada, diz qual CAR cobre aquele ponto. O botão "Qual CAR está onde estou?" faz o mesmo com
  a localização do aparelho.
- **Filtros:** município e situação do cadastro à vista; em "Mais filtros", condição, faixa de área,
  "mudou desde", tema ambiental declarado e sobreposição apontada pelo Sicar (terra indígena, unidade
  de conservação, quilombo, área embargada, terras da União). Os filtros ficam no endereço da página,
  com os mesmos nomes da API, então o link pode ser compartilhado já filtrado, por exemplo
  `#/?municipio=1400209&status=SU` (imóveis suspensos em Caracaraí).
- **Ficha do imóvel:** abre com um resumo em linguagem simples (situação do cadastro, área, Reserva
  Legal e vegetação declaradas, sobreposições apontadas pelo Sicar). Em "Ver detalhes técnicos" ficam
  o perímetro exato, a área de cada tema ambiental em hectares e em % do imóvel e o link da API. As
  sobreposições com outros imóveis e o histórico de mudanças ficam sempre visíveis. Cada ficha tem um
  link próprio, que pode ser compartilhado.
- **Exportação com 1 clique:** baixa o resultado filtrado em CSV, GeoJSON ou Parquet, gerado no
  próprio navegador.
- **Estatísticas:** números por UF e por município (status, condição, área, temas ambientais,
  sobreposições). Um clique leva ao mapa com o recorte filtrado, como os 181 imóveis que o Sicar
  aponta sobre terra indígena em Roraima.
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
curl "$API/imoveis?sobreposicao=area_indigena&limite=10"           # sobre terra indígena, segundo o Sicar
curl "$API/imoveis?tema=reserva_legal&municipio=1400407"             # declarou Reserva Legal
curl "$API/imoveis/RR-1400407-00060358439A4F148F68D5DDD93E67DE"     # um imóvel, com temas, sobreposições e mudanças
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
WFS públicos do Sicar ──1x/semana──> coletor ──> fotografia, temas e cadastro .parquet (GitHub Release)
                                                        │
                                      build: GeoParquet ordenado (Hilbert) + bbox,
                                      temas ambientais por imóvel, sobreposições,
                                      mudanças entre fotografias,
                                      PMTiles, dicionário, manifesto
                                                        │
                                          pacote estático (GitHub Pages / CDN)
                                           │                              │
                        navegador: DuckDB-WASM + MapLibre       API fina: FastAPI + DuckDB
                        (HTTP Range, sem servidor)              (sem banco próprio)
```

| Parte | Pasta | O que faz |
|---|---|---|
| Coletor | `data-pipeline/coletar.py` | Pagina os WFS com pausa entre chamadas. Para no primeiro 403/429 e nunca publica fotografia parcial. A coleta temática (~1 h em RR) retoma de onde parou se cair. |
| Build | `data-pipeline/build.py` | Gera `imoveis.parquet` (GeoParquet 1.1 com bbox e as áreas de cada tema), `temas.parquet`, `sobreposicoes.parquet`, `mudancas.parquet`, `imoveis.pmtiles`, `temas.pmtiles`, `dicionario.json`, `manifesto.json` e `dados.html`. |
| Publicação | `.github/workflows/` | `coletar.yml` roda toda segunda-feira e grava a fotografia como Release. `publicar.yml` refaz o pacote com todas as fotografias, gera o portal e publica no Pages. |
| API | `backend/` | Lê o mesmo pacote estático e recarrega quando o manifesto muda. |
| Benchmark | `benchmarks/` | Carga na API com p50/p95/p99, CPU e RAM. Resultados no [README da pasta](benchmarks/README.md). |
| Portal | `frontend/` | Vite + React + MapLibre + DuckDB-WASM. Os arquivos levam o hash da versão na URL, para o cache não misturar versões. |

**Por que escala:** a consulta não passa por nenhum servidor nosso. O custo por usuário a mais é o de um
CDN servindo arquivos. Para a escala nacional, o mesmo pacote vai para um bucket S3 ou R2, um
arquivo por UF. O Sicar recebe uma leitura por semana, não uma por consulta.

A API é a parte com servidor. No tamanho do plano gratuito do Render (0,1 CPU, 512 MB), com Roraima
inteira, ela responde a ficha de um imóvel em 92 ms (p50) e aguenta 50 usuários simultâneos sem erro;
com 1 CPU, a mesma ficha sai em 6 ms. Detalhes em [benchmarks/README.md](benchmarks/README.md).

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

Para coletar uma UF do Sicar: `python data-pipeline/coletar.py --uf rr` (imóveis) e
`python data-pipeline/coletar.py --uf rr --temas` (temas ambientais e cadastro).

## Testes

```bash
cd data-pipeline && ../.venv/bin/python -m pytest   # coletor e build
cd backend && ../.venv/bin/python -m pytest         # um teste por endpoint, sobre a amostra real
cd frontend && npm test                             # SQL do portal no DuckDB-WASM, contra a amostra
```

## Quanto custa

R$ 0 por mês. Tudo roda em planos gratuitos, e os números abaixo foram medidos em 21/12/2026 com
Roraima e Amapá (48.257 imóveis).

| Peça | Serviço | Uso medido | Limite do plano gratuito |
|---|---|---|---|
| Portal e dados publicados | GitHub Pages | 732 MB (RR 340 MB + AP 310 MB + portal 82 MB) | 1 GB por site; 100 GB/mês de banda (limite flexível) |
| Coleta semanal e publicação | GitHub Actions | ~11 min por semana (coleta 4 min, publicação 7 min) | grátis em repositório público, sem cota |
| Histórico das fotografias | GitHub Releases | ~11 MB por semana, mais ~450 MB por coleta temática das duas UFs | sem limite de tamanho total nem de banda; até 2 GiB por arquivo |
| API | Render (free) | 1 serviço, 0,1 CPU / 512 MB | 750 h/mês (cobre um serviço 24 h); dorme após 15 min sem uso |
| Mapa de fundo e satélite | OpenFreeMap, Esri World Imagery | — | sem chave; atribuição exigida |

**Quanto cada visita baixa.** A primeira visita transfere cerca de 16 MB do nosso site:
- 8,3 MB do DuckDB-WASM, já comprimido;
- 4,5 MB das colunas de `imoveis.parquet` das duas UFs (sem a geometria, que só é lida imóvel a imóvel);
- 2,0 MB de sobreposições;
- cerca de 1,5 MB de código, fontes e tiles dos imóveis.

O mapa aparece antes de o DuckDB terminar. Medido em 20/12/2026, só com RR, em 4G simulada: mapa em 2,9 s,
lista e filtros em 36,8 s.

Os arquivos levam o hash da versão no endereço, então a visita seguinte usa o cache do navegador.
Com 100 GB de banda, o Pages comporta perto de 6.000 primeiras visitas por mês antes do limite
flexível. O mapa de fundo e as extensões do DuckDB vêm de outros servidores e não entram nessa conta.

**Onde para de caber.** O que cresce é a camada temática: `temas.parquet` tem 269 MB em Roraima e
262 MB no Amapá, mesmo com 40% menos imóveis. Uma terceira UF do mesmo porte já passa do 1 GB do Pages. Daí em diante, os
Parquet podem ir para qualquer armazenamento de objetos que aceite leitura por HTTP Range e CORS. No
portal, muda só o endereço-base dos arquivos (a função `url` em `frontend/src/lib/dados.ts`); na API,
a variável `CAR_DADOS`. A API não guarda dados: lê os mesmos arquivos publicados e é um container
Docker (`backend/Dockerfile`), que roda em qualquer serviço que aceite Docker.

Fontes dos limites: [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
[GitHub Actions](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions),
[Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases),
[Render free](https://render.com/docs/free).

## Limites conhecidos

- Só Roraima e Amapá no piloto. As outras UFs usam o mesmo código; falta coletar e caber no Pages (ver
  [Quanto custa](#quanto-custa)).
- Em 20/12/2026 o Sicar recusou conexão dos runners do GitHub Actions (timeout), enquanto respondia
  normalmente de uma conexão brasileira. A primeira fotografia do AP foi coletada fora do Actions com o
  mesmo `coletar.py`, e a Release diz isso. Em 21/12 o Actions voltou a coletar RR normalmente. Quando uma
  coleta falha, o portal mostra a última fotografia publicada e avisa no cabeçalho quantos dias ela tem,
  depois de 8 dias.
- Dos temas, entram Reserva Legal, APP, vegetação nativa e área consolidada. Hidrografia, uso restrito,
  servidão e infraestrutura existem no mesmo WFS e ficaram de fora.
- As sobreposições com terra indígena, unidade de conservação etc. são as que o próprio Sicar calcula.
  O Sicar não documenta a unidade; os valores são compatíveis com hectares.
- Não há busca pelo nome do proprietário. O nome não está nos dados públicos do Sicar (LGPD), e o
  portal não tenta obtê-lo de outra fonte.
- O histórico começa em 08/12/2026, a primeira fotografia.
- A fonte tem divergências: geometrias inválidas, código com município diferente do informado, área
  declarada diferente da calculada. O build não as esconde. Elas estão contadas em `dicionario.json`
  e na página de dados.

## Licença

[MIT](LICENSE). Código e pacote de dados abertos, sem dependência de software pago no núcleo.
