# CAR sem servidor + histórico — desenho do protótipo (InovaCAR, Desafio 3)

Data: 04/12/2026 · Autores: Juliano e Rafael · Prazo de inscrição: 22/01/2027

## 1. Por que este desenho

O briefing oficial do Desafio 3 pergunta: *"Como disponibilizar o acervo de dados do CAR de forma
interoperável, com alta performance, transparente e segura para diferentes perfis de usuários, sem
comprometer a infraestrutura do sistema?"*

Pontos do briefing que orientam as decisões:

- Problema: baixar bases completas para consultas pontuais gera tráfego excessivo e lentidão no Sicar;
  faltam interfaces analíticas para leigos.
- Usuário: pesquisadores, fiscais e técnicos de monitoramento. Dores: burocracia, instabilidade,
  qualidade do dado e dicionários de dados insatisfatórios.
- Demanda citada: verificação de conformidade em massa e simultânea pelos bancos no crédito rural.
- Desejado: APIs de consulta pontual; filtros pré-download (ex.: "analisados no último mês", "área a
  recompor"); classificação de imóveis; linha do tempo de gargalos.
- Vetado: redesign visual sem ganho real de back-end; propostas só conceituais.
- O Manual do Participante pede solução com "funcionamento comprovado" e demonstrável "em ambiente
  real de teste". Entrega: dois vídeos mp4 de até 3 min (protótipo e pitch).

Concorrentes públicos no Desafio 3 já cobrem API em PostGIS, GeoParquet com H3, fila de análise e
chatbot. A diferença deste protótipo:

1. **Nenhum servidor no caminho da consulta.** O Sicar é lido uma vez por ciclo. Depois disso, tudo é
   servido como arquivo estático em CDN, e o navegador consulta direto com DuckDB-WASM.
2. **Histórico próprio.** A camada pública não tem data de análise nem log de mudanças: a camada
   `sicar_imoveis_historico_<uf>` não traz `condicao` nem data de mudança. Fotografias semanais da base
   permitem responder "o que mudou e quando".

## 2. Fonte de dados (verificada em 04/12/2026)

WFS público `https://geoserver.car.gov.br/geoserver/sicar/wfs`, camada `sicar:sicar_imoveis_<uf>`. Não
tem captcha. RR tem 30.366 imóveis.

| Campo | Tipo |
|---|---|
| cod_imovel | string (não é único na base; ver dicionário do CAR Aberto) |
| status_imovel | string (AT, PE, SU, CA) |
| dat_criacao | dateTime |
| area | decimal (ha) |
| condicao | string, anulável |
| uf, municipio | string |
| cod_municipio_ibge | int |
| m_fiscal | decimal |
| tipo_imovel | string (IRU, AST, PCT) |
| geo_area_imovel | MultiSurface |

Alternativa: o zip do download público, que traz `dat_atuali` mas exige captcha.

Camadas temáticas (APP, ARL, área embargada etc.) existem no WFS
`consulta.car.gov.br/geoserver/consulta_publica/wfs`. Ficam **fora do piloto**.

## 3. Arquitetura

```
WFS Sicar ──(1x/semana, limitado)──> Coletor ──> fotografia_<uf>_<data>.parquet (GitHub Release)
                                                        │
                                                      Build
                                                        │
                                   pacote estático (GitHub Pages; R2/S3 na escala nacional)
                                     │                  │                         │
                             Portal (DuckDB-WASM   API fina (FastAPI +      Pesquisador (URL do
                             + MapLibre/PMTiles)   DuckDB nos mesmos        Parquet no DuckDB,
                                                   arquivos)                QGIS, R, pandas)
```

Piloto: Roraima, camada de imóveis e sobreposições entre imóveis.

## 4. Componentes

### 4.1 Coletor — `data-pipeline/coletar.py`
- Pagina o WFS com 1.000 registros por chamada, uma chamada por vez, com intervalo entre chamadas e
  teto de chamadas.
- Grava `fotografia_<uf>_<aaaa-mm-dd>.parquet` com os campos originais e a geometria.
- Roda semanalmente no GitHub Actions e publica a fotografia como asset de um Release
  `fotografia-<uf>-<data>`.

### 4.2 Build — `data-pipeline/build.py` (reescrito para o esquema real)
Lê todas as fotografias e gera:

```
publico/
  <uf>/imoveis.parquet        última fotografia; ordem Hilbert, bbox covering, zstd
  <uf>/mudancas.parquet       cod_imovel, data_de, data_para, campo, valor_de, valor_para
  <uf>/sobreposicoes.parquet  cod_imovel_a, cod_imovel_b, area_ha
  <uf>/imoveis.pmtiles
  dicionario.json             campos, tipos, valores reais de condicao, divergências conhecidas
  manifesto.json              fotografias, datas, contagens, geometrias corrigidas, hash dos arquivos
```

- `mudancas` compara fotografias consecutivas e registra:
  - entrada e saída de imóveis;
  - mudança de `status_imovel`, `condicao` e `area`;
  - mudança de geometria.
- A chave da linha é um hash de `cod_imovel` + campos, porque `cod_imovel` não é único.
- PMTiles via tippecanoe em container (`tippecanoe.Dockerfile`).

### 4.3 Publicação estática
- No piloto, GitHub Pages, que responde HTTP Range.
- O README documenta R2/S3 para a escala nacional.

### 4.4 API fina — `backend/` (FastAPI + DuckDB, sem banco próprio)
- `GET /imoveis/{cod}`
- `GET /imoveis?municipio=&status=&condicao=&mudou_desde=&area_min=&area_max=`: paginado; com
  `formato=csv|geojson|parquet` exporta o recorte filtrado.
- `POST /verificacao`: lote de até 1.000 códigos; devolve, por imóvel, status, condição, sobreposições
  e última mudança.
- `GET /estatisticas/{municipio}`
- `GET /mudancas?desde=`
- OpenAPI automático; ETag pela versão do manifesto.

### 4.5 Portal — `frontend/` (Vite + React + MapLibre + DuckDB-WASM)
- Mapa sobre o PMTiles.
- Busca por código ou município.
- Os mesmos filtros da API, executados no navegador.
- Linha do tempo "o que mudou".
- Exportação com 1 clique.
- Página do dicionário de dados.

### 4.6 Benchmark — `benchmarks/`
- Bytes trafegados e tempo de "conferir um imóvel" de três formas: zip da UF inteira, API e Parquet
  no navegador.
- Teste de carga com k6 na API e na CDN.

### Fora de escopo
- Chatbot: opcional no briefing e já presente em dois concorrentes.
- Camadas temáticas.
- Outras UFs, até o piloto de RR estar completo.

## 5. Falhas

- **Coletor:**
  - Para no primeiro 403, 429 ou "Acesso negado", sem retry, e a Action falha de forma visível.
  - Fotografia parcial nunca é publicada: o total paginado tem que bater com `numberMatched`.
- **Build:**
  - Geometria inválida passa por `ST_MakeValid` e é contada no manifesto.
  - Código duplicado é mantido.
  - Divergências vão para o dicionário, nunca são corrigidas em silêncio.
- **API e portal:**
  - Filtro sem resultado devolve lista vazia.
  - Limite explícito de resultados, com paginação acima dele.
  - A data da fotografia aparece sempre.

## 6. Testes

- **Coletor:** transporte falso; cobre paginação, parada no 403 e contagem divergente.
- **Build:**
  - Usa uma amostra **real** pequena de RR versionada em `sample-data/`, no lugar do mock.
  - Cobre dicionário, mudanças entre duas fotografias derivadas da amostra e sobreposições.
- **API:** um teste por endpoint, sobre a mesma amostra.
- **Portal:** teste rápido no Chrome (carregar, filtrar, exportar).

## 7. Cronograma

| Semana | Entrega |
|---|---|
| 04–07/12 | Coletor + 1ª fotografia de RR + Action semanal (urgente: cada semana de atraso é uma fotografia a menos) |
| 08–14/12 | Build real + publicação no Pages |
| 15–28/12 | API e Portal em paralelo, sobre o contrato da seção 4 |
| 29/12–08/01 | Benchmark + README + licença |
| 09–15/01 | Ajustes; roteiro e gravação dos 2 vídeos |
| 16–22/01 | Folga e inscrição |

Divisão API/Portal entre Juliano e Rafael: a definir.

## 8. Fontes

- Briefing dos Desafios, Ciclo 1:
  https://repositorio.enap.gov.br/server/api/core/bitstreams/61b61be7-bdfd-4ab6-b982-3c6661319b30/content
- Manual do Participante:
  https://repositorio.enap.gov.br/server/api/core/bitstreams/a7241f07-14c5-4525-a04f-08eab67dbd15/content
- Página do InovaCAR: https://desafios.enap.gov.br/desafios/inova-car/
- Dicionário de dados real (CAR Aberto, GO): https://github.com/guiaech/inovacar/blob/main/docs/dicionario.md
