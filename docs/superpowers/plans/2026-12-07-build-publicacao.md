# Build e publicação estática — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: usar superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** transformar as fotografias semanais do coletor no pacote estático da spec (seção 4.2) e publicá-lo no GitHub Pages, servido com HTTP Range.

**Arquitetura:**
- `data-pipeline/build.py` lê todas as `fotografia_<uf>_<data>.parquet` e gera, por UF:
  - `imoveis.parquet`: última fotografia, ordem Hilbert, coluna `bbox` com covering GeoParquet 1.1, zstd;
  - `sobreposicoes.parquet`;
  - `mudancas.parquet`;
  - `imoveis.pmtiles`, opcional.
- Gera também `dicionario.json` e `manifesto.json`.
- Uma Action roda o build depois de cada coleta e publica no Pages.
- O mock e os shapefiles sintéticos saem; os testes passam a usar uma amostra real de RR.
- Este é o subsistema 2 de 5 da spec `docs/superpowers/specs/2026-12-04-car-sem-servidor-design.md`.

**Stack:** Python 3.12, DuckDB 2.0 + `spatial`, pytest, tippecanoe 2.79.0 em Docker, GitHub Actions, GitHub Pages.

---

## Fatos medidos na fotografia real de RR (07/12/2026, 30.380 imóveis)

- **Geometrias:**
  - todas vêm como MultiPolygon e nenhuma é nula;
  - 8 são inválidas, e `ST_MakeValid` transforma 3 delas em GeometryCollection, por isso aplicamos também `ST_CollectionExtract(…, 3)`.
- **Códigos:**
  - nenhum `cod_imovel` se repete;
  - em 48 imóveis, o município embutido no código (`RR-<ibge>-…`) é diferente de `cod_municipio_ibge`.
- **Área:** a área calculada em EPSG:5880 (SIRGAS 2000 / Brazil Polyconic) desvia da `area` declarada em 0,55% na mediana, e nenhum imóvel passa de 5%.
- **Sobreposições:**
  - `ST_Intersects` acha 74.738 pares; 54.038 têm área em comum maior que zero;
  - a junção espacial só usa o índice quando o `ON` tem apenas `ST_Intersects`. Com `a.cod_imovel < b.cod_imovel` no `ON`, levou 348 s; juntando por id inteiro numa tabela à parte e filtrando depois, 4,2 s no total.
- **GeoParquet:** o DuckDB 2.0 grava o metadado `geo` 1.0.0 sem `covering`. Com `GEOPARQUET_VERSION 'NONE'` + `KV_METADATA {geo: '…'}` gravamos o 1.1.0 com covering, e a geometria continua lida como GEOMETRY.
- **Hilbert:** a ordenação por `ST_Hilbert` com row groups de 2.048 linhas leva 0,1 s e dá 15 row groups.
- **Estabilidade:** duas coletas no mesmo dia (local e Action) deram `md5(ST_AsWKB(geometry))` idêntico nos 30.380 imóveis. O hash detecta mudança de geometria sem falso positivo.
- **Amostra:** Normandia + Pacaraima + as 8 inválidas + os 48 com município divergente dá 210 imóveis e 61 KB, com os 4 status, 8 valores de `condicao`, 14 municípios e 45 pares com área em comum.
- **Docker** não está rodando na máquina do Juliano. O teste de PMTiles é pulado localmente; a prova é no CI (Tarefa 7).

## Decisões deste plano

- **Chave das mudanças:**
  - `cod_imovel`, quando aparece uma vez só nas duas fotografias;
  - os códigos repetidos em qualquer uma das duas são comparados como conjunto de registros e geram uma linha `registros_repetidos`.
  - Hoje não há nenhum em RR, mas a spec diz que o código não é único na base nacional.
- **Sobreposição** é área em comum maior que zero; só encostar não conta. O filtro de tamanho mínimo fica para quem consome; o dicionário avisa que lascas menores que 0,01 ha costumam ser ruído de digitalização.
- **Pasta de saída:** `publico/` na raiz, ignorada pelo git. O Pages recebe a pasta como artefato e nada disso é commitado.

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `sample-data/fotografia_rr_2026-12-08.parquet` (criar) | amostra real de 210 imóveis |
| `sample-data/LEIAME.md` (criar) | de onde veio a amostra e como refazê-la |
| `data-pipeline/build.py` (reescrever) | imóveis, sobreposições, mudanças, medidas, manifesto, PMTiles, CLI |
| `data-pipeline/dicionario.py` (criar) | textos fixos do dicionário de dados |
| `data-pipeline/test_build.py` (criar) | testes sobre a amostra |
| `.github/workflows/publicar.yml` (criar) | build + deploy no Pages depois de cada coleta |
| `data-pipeline/mock_sicar.py`, `data-pipeline/test_pipeline.py`, `sample-data/raw/` (apagar) | mock substituído pela amostra real |
| `.gitignore` (modificar) | `publico/` |

Comandos rodam da raiz (`F:\simplica-CAR`) com o `.venv` existente. A fotografia real está em `coletas/fotografia_rr_2026-12-08.parquet`.

Commits só com autorização do Juliano: os passos de commit valem depois que ele mandar.

---

### Tarefa 1: amostra real no lugar do mock

**Arquivos:**
- Criar: `sample-data/fotografia_rr_2026-12-08.parquet`, `sample-data/LEIAME.md`
- Apagar: `data-pipeline/mock_sicar.py`, `data-pipeline/test_pipeline.py`, `sample-data/raw/`

- [ ] **Passo 1: extrair a amostra**

Rodar:

```bash
.venv/Scripts/python -c "
import duckdb; c = duckdb.connect(); c.sql('LOAD spatial')
c.execute('''COPY (SELECT * FROM 'coletas/fotografia_rr_2026-12-08.parquet'
  WHERE cod_municipio_ibge IN (1400407, 1400456) OR NOT ST_IsValid(geometry)
     OR split_part(cod_imovel, '-', 2) <> CAST(cod_municipio_ibge AS VARCHAR)
  ORDER BY id_feicao) TO 'sample-data/fotografia_rr_2026-12-08.parquet' (FORMAT PARQUET, COMPRESSION ZSTD)''')
print(c.execute('''SELECT count(*), count(*) FILTER (NOT ST_IsValid(geometry)), count(DISTINCT status_imovel)
  FROM 'sample-data/fotografia_rr_2026-12-08.parquet' ''').fetchall())"
```

Esperado: `[(210, 8, 4)]`, arquivo de cerca de 61 KB.

- [ ] **Passo 2: documentar a origem**

`sample-data/LEIAME.md`:

````markdown
# Amostra real de Roraima

`fotografia_rr_2026-12-08.parquet` tem 210 imóveis da fotografia de 08/12/2026
(Release `fotografia-rr-2026-12-08`), tirada do WFS público do Sicar pelo
`data-pipeline/coletar.py`. Mesmo esquema da fotografia completa.

Entram na amostra:
- todos os imóveis de Normandia (1400407) e Pacaraima (1400456);
- as 8 geometrias inválidas do estado;
- os 48 imóveis cujo código traz um município diferente de `cod_municipio_ibge`.

Para refazer a partir da fotografia completa:

```sql
COPY (SELECT * FROM 'fotografia_rr_2026-12-08.parquet'
  WHERE cod_municipio_ibge IN (1400407, 1400456) OR NOT ST_IsValid(geometry)
     OR split_part(cod_imovel, '-', 2) <> CAST(cod_municipio_ibge AS VARCHAR)
  ORDER BY id_feicao) TO 'amostra.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);
```
````

- [ ] **Passo 3: apagar o mock**

Rodar: `git rm -q -r data-pipeline/mock_sicar.py data-pipeline/test_pipeline.py sample-data/raw`

- [ ] **Passo 4: commit** (com autorização)

```bash
git add sample-data/
git commit -m "Amostra real de RR no lugar do mock"
```

---

### Tarefa 2: imoveis.parquet (Hilbert, bbox, covering)

**Arquivos:**
- Reescrever: `data-pipeline/build.py`
- Criar: `data-pipeline/test_build.py`

- [ ] **Passo 1: escrever os testes que falham**

`data-pipeline/test_build.py`:

```python
import json
from pathlib import Path

import pytest

import build

AMOSTRA = Path(__file__).parent.parent / "sample-data" / "fotografia_rr_2026-12-08.parquet"


@pytest.fixture
def con():
    return build.conectar()


def test_imoveis_corrige_ordena_e_declara_bbox(con, tmp_path):
    destino = tmp_path / "imoveis.parquet"
    assert build.imoveis(con, AMOSTRA, destino) == 8
    f = destino.as_posix()

    assert con.execute(f"SELECT count(*), count(*) FILTER (NOT ST_IsValid(geometry)), "
                       f"count(*) FILTER (geometria_corrigida) FROM '{f}'").fetchone() == (210, 0, 8)
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{f}'").fetchall()]
    assert colunas == ["id_feicao", "cod_imovel", "status_imovel", "dat_criacao", "area", "condicao", "uf",
                       "municipio", "cod_municipio_ibge", "m_fiscal", "tipo_imovel", "geometry",
                       "geometria_corrigida", "bbox"]

    geo = json.loads(dict(con.execute(
        f"SELECT decode(key), decode(value) FROM parquet_kv_metadata('{f}')").fetchall())["geo"])
    assert geo["version"] == "1.1.0"
    assert geo["columns"]["geometry"]["covering"]["bbox"]["xmin"] == ["bbox", "xmin"]

    # bbox confere com a geometria e cai dentro de Roraima
    assert con.execute(f"""SELECT count(*) FROM '{f}' WHERE bbox.xmin <> ST_XMin(geometry)
        OR bbox.ymax <> ST_YMax(geometry) OR bbox.xmin NOT BETWEEN -64.9 AND -58.8
        OR bbox.ymin NOT BETWEEN -1.6 AND 5.3""").fetchone()[0] == 0

    # Hilbert: vizinhos no arquivo são vizinhos no mapa
    def salto(arquivo):
        return con.execute(f"""SELECT avg(ST_Distance(c, ant)) FROM (
            SELECT ST_Centroid(geometry) AS c,
                   lag(ST_Centroid(geometry)) OVER (ORDER BY file_row_number) AS ant
            FROM read_parquet('{arquivo}', file_row_number = true))""").fetchone()[0]
    assert salto(f) < salto(AMOSTRA.as_posix()) / 2
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_build.py -v`
Esperado: `AttributeError: module 'build' has no attribute 'conectar'`. O `build.py` antigo ainda existe.

- [ ] **Passo 3: implementação mínima**

Substituir todo o conteúdo de `data-pipeline/build.py` por:

```python
"""Gera o pacote estático a partir das fotografias do coletor.

  <saida>/<uf>/imoveis.parquet        última fotografia; ordem Hilbert, coluna bbox
                                      (covering GeoParquet 1.1), zstd
  <saida>/<uf>/sobreposicoes.parquet  pares de imóveis com área em comum > 0
  <saida>/<uf>/mudancas.parquet       diferenças entre fotografias consecutivas
  <saida>/<uf>/imoveis.pmtiles        só com --tiles (Docker + tippecanoe)
  <saida>/dicionario.json
  <saida>/manifesto.json

    python build.py --fotografias ../coletas --saida ../publico [--tiles]
"""
import json
from pathlib import Path

import duckdb

# SIRGAS 2000 / Brazil Polyconic: área em m² válida para o país todo
AREA_HA = "ST_Area(ST_Transform({g}, 'OGC:CRS84', 'EPSG:5880')) / 1e4"

# o DuckDB 2.0 grava o "geo" 1.0.0, sem covering; gravamos o 1.1.0 à mão
GEO = {"version": "1.1.0", "primary_column": "geometry", "columns": {"geometry": {
    "encoding": "WKB", "geometry_types": ["Polygon", "MultiPolygon"],
    "covering": {"bbox": {k: ["bbox", k] for k in ("xmin", "ymin", "xmax", "ymax")}}}}}


def conectar():
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true")
    return con


def imoveis(con, fotografia, destino):
    """Carrega a fotografia na tabela `imovel` e grava pronta para leitura remota.
    Devolve quantas geometrias inválidas foram corrigidas."""
    con.execute(f"""CREATE OR REPLACE TABLE imovel AS
        SELECT * EXCLUDE geometry,
               ST_CollectionExtract(ST_MakeValid(geometry), 3) AS geometry,
               coalesce(NOT ST_IsValid(geometry), false) AS geometria_corrigida
        FROM '{fotografia.as_posix()}'""")
    con.execute(f"""COPY (
        SELECT *, {{'xmin': ST_XMin(geometry), 'ymin': ST_YMin(geometry),
                    'xmax': ST_XMax(geometry), 'ymax': ST_YMax(geometry)}} AS bbox
        FROM imovel
        ORDER BY ST_Hilbert(geometry, (SELECT ST_Extent(ST_Extent_Agg(geometry)) FROM imovel))
    ) TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 2048,
         GEOPARQUET_VERSION 'NONE', KV_METADATA {{geo: '{json.dumps(GEO)}'}})""")
    return con.execute("SELECT count(*) FILTER (geometria_corrigida) FROM imovel").fetchone()[0]
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest -q`
Esperado: 13 passed (1 de `test_build.py` + 12 de `test_coletar.py`).

- [ ] **Passo 5: commit** (com autorização)

```bash
git add data-pipeline/build.py data-pipeline/test_build.py
git commit -m "Build: imoveis.parquet com ordem Hilbert e covering GeoParquet 1.1"
```

---

### Tarefa 3: sobreposicoes.parquet

**Arquivos:**
- Modificar: `data-pipeline/build.py`, `data-pipeline/test_build.py`

- [ ] **Passo 1: escrever o teste que falha**

Acrescentar ao fim de `data-pipeline/test_build.py`:

```python
def test_sobreposicoes_tem_area_e_ignora_quem_so_encosta(con, tmp_path):
    build.imoveis(con, AMOSTRA, tmp_path / "imoveis.parquet")
    destino = tmp_path / "sobreposicoes.parquet"
    assert build.sobreposicoes(con, destino) == 45

    linhas = con.execute(f"SELECT cod_imovel_a, cod_imovel_b, area_ha FROM '{destino.as_posix()}'").fetchall()
    assert all(a < b and ha > 0 for a, b, ha in linhas)
    assert len({(a, b) for a, b, _ in linhas}) == 45            # nenhum par repetido
    # há pares que só encostam, e eles ficaram de fora
    assert con.execute("""SELECT count(*) FROM imovel a JOIN imovel b
        ON ST_Intersects(a.geometry, b.geometry) WHERE a.cod_imovel < b.cod_imovel""").fetchone()[0] > 45
    # a área em comum nunca passa da área declarada do menor dos dois (folga de 6% para o cálculo)
    assert con.execute(f"""SELECT count(*) FROM '{destino.as_posix()}' s
        JOIN imovel a ON a.cod_imovel = s.cod_imovel_a JOIN imovel b ON b.cod_imovel = s.cod_imovel_b
        WHERE s.area_ha > least(a.area, b.area) * 1.06""").fetchone()[0] == 0
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_build.py -v`
Esperado: o teste novo falha com `AttributeError: module 'build' has no attribute 'sobreposicoes'`.

- [ ] **Passo 3: implementação mínima**

Acrescentar ao fim de `data-pipeline/build.py`:

```python
def sobreposicoes(con, destino):
    """Pares (a < b) de imóveis da tabela `imovel` com área em comum > 0. Devolve o número de pares."""
    con.execute("""CREATE OR REPLACE TABLE ids AS
        SELECT row_number() OVER () AS id, cod_imovel, geometry FROM imovel WHERE geometry IS NOT NULL""")
    # Só ST_Intersects no ON: qualquer outra condição tira a junção do índice espacial
    # (348 s contra 1,7 s em RR, medido em 07/12/2026). O filtro vem depois.
    con.execute("""CREATE OR REPLACE TABLE par AS
        SELECT a.id AS ia, b.id AS ib FROM ids a JOIN ids b ON ST_Intersects(a.geometry, b.geometry)""")
    con.execute(f"""CREATE OR REPLACE TABLE sobreposicao AS
        SELECT * FROM (
            SELECT least(a.cod_imovel, b.cod_imovel) AS cod_imovel_a,
                   greatest(a.cod_imovel, b.cod_imovel) AS cod_imovel_b,
                   {AREA_HA.format(g='ST_Intersection(a.geometry, b.geometry)')} AS area_ha
            FROM par JOIN ids a ON a.id = par.ia JOIN ids b ON b.id = par.ib
            WHERE par.ia < par.ib)
        WHERE area_ha > 0""")
    con.execute(f"""COPY (SELECT * FROM sobreposicao ORDER BY cod_imovel_a, cod_imovel_b)
        TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    return con.execute("SELECT count(*) FROM sobreposicao").fetchone()[0]
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest -q`
Esperado: 14 passed.

- [ ] **Passo 5: commit** (com autorização)

```bash
git add data-pipeline/build.py data-pipeline/test_build.py
git commit -m "Build: sobreposições entre imóveis com área em comum"
```

---

### Tarefa 4: mudancas.parquet

**Arquivos:**
- Modificar: `data-pipeline/build.py`, `data-pipeline/test_build.py`

- [ ] **Passo 1: escrever os testes que falham**

Acrescentar ao fim de `data-pipeline/test_build.py`:

```python
def test_mudancas_entre_duas_fotografias(con, tmp_path):
    import shutil
    from datetime import date

    a = AMOSTRA.as_posix()
    c = [r[0] for r in con.execute(f"SELECT cod_imovel FROM '{a}' ORDER BY cod_imovel LIMIT 6").fetchall()]
    f0 = tmp_path / "fotografia_rr_2026-12-08.parquet"
    shutil.copy(AMOSTRA, f0)
    f1 = tmp_path / "fotografia_rr_2026-12-15.parquet"
    con.execute(f"""COPY (
        SELECT * REPLACE (
            CASE WHEN cod_imovel = '{c[0]}' THEN 'XX' ELSE status_imovel END AS status_imovel,
            CASE WHEN cod_imovel = '{c[1]}' THEN 'Condição de teste' ELSE condicao END AS condicao,
            CASE WHEN cod_imovel = '{c[2]}' THEN area + 1 ELSE area END AS area,
            CASE WHEN cod_imovel = '{c[3]}' THEN (SELECT geometry FROM '{a}' WHERE cod_imovel = '{c[4]}')
                 ELSE geometry END AS geometry)
        FROM '{a}' WHERE cod_imovel <> '{c[4]}'                                  -- c4 sai
        UNION ALL SELECT * REPLACE ('RR-1400407-NOVO' AS cod_imovel) FROM '{a}' WHERE cod_imovel = '{c[0]}'
        UNION ALL SELECT * FROM '{a}' WHERE cod_imovel = '{c[5]}'                -- c5 fica repetido
    ) TO '{f1.as_posix()}' (FORMAT PARQUET)""")

    destino = tmp_path / "mudancas.parquet"
    assert build.mudancas(con, [(date(2026, 12, 8), f0), (date(2026, 12, 15), f1)], destino) == 7
    linhas = con.execute(f"SELECT cod_imovel, campo, valor_de, valor_para, data_de, data_para "
                         f"FROM '{destino.as_posix()}'").fetchall()
    assert {(l[0], l[1]) for l in linhas} == {
        (c[0], "status_imovel"), (c[1], "condicao"), (c[2], "area"), (c[3], "geometria"),
        (c[4], "saida"), ("RR-1400407-NOVO", "entrada"), (c[5], "registros_repetidos")}
    status = next(l for l in linhas if l[1] == "status_imovel")
    assert status[2] in ("AT", "PE", "SU", "CA") and status[3] == "XX"
    assert {(l[4], l[5]) for l in linhas} == {(date(2026, 12, 8), date(2026, 12, 15))}


def test_mudancas_com_uma_fotografia_so_tem_o_esquema(con, tmp_path):
    from datetime import date

    destino = tmp_path / "mudancas.parquet"
    assert build.mudancas(con, [(date(2026, 12, 8), AMOSTRA)], destino) == 0
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{destino.as_posix()}'").fetchall()]
    assert colunas == ["cod_imovel", "data_de", "data_para", "campo", "valor_de", "valor_para"]
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_build.py -v`
Esperado: os 2 testes novos falham com `AttributeError: module 'build' has no attribute 'mudancas'`.

- [ ] **Passo 3: implementação mínima**

Acrescentar ao fim de `data-pipeline/build.py`:

```python
def mudancas(con, fotos, destino):
    """fotos: [(data, caminho)] em ordem de data. Compara cada par consecutivo e devolve o
    número de mudanças. Chave: cod_imovel. Códigos repetidos em qualquer das duas fotografias
    são comparados como conjunto de registros (campo `registros_repetidos`)."""
    con.execute("""CREATE OR REPLACE TABLE mudanca (cod_imovel VARCHAR, data_de DATE, data_para DATE,
                   campo VARCHAR, valor_de VARCHAR, valor_para VARCHAR)""")
    for (d0, f0), (d1, f1) in zip(fotos, fotos[1:]):
        for nome, f in (("a", f0), ("b", f1)):
            con.execute(f"""CREATE OR REPLACE TABLE {nome} AS
                SELECT cod_imovel, status_imovel, condicao, CAST(area AS VARCHAR) AS area,
                       md5(ST_AsWKB(geometry)) AS geometria
                FROM '{f.as_posix()}'""")
        datas = f"DATE '{d0}', DATE '{d1}'"
        con.execute(f"""INSERT INTO mudanca
            WITH rep AS (SELECT cod_imovel FROM a GROUP BY 1 HAVING count(*) > 1
                         UNION SELECT cod_imovel FROM b GROUP BY 1 HAVING count(*) > 1),
                 ua AS (FROM a ANTI JOIN rep USING (cod_imovel)),
                 ub AS (FROM b ANTI JOIN rep USING (cod_imovel)),
                 la AS (FROM ua UNPIVOT INCLUDE NULLS
                        (valor FOR campo IN (status_imovel, condicao, area, geometria))),
                 lb AS (FROM ub UNPIVOT INCLUDE NULLS
                        (valor FOR campo IN (status_imovel, condicao, area, geometria))),
                 hashes AS (SELECT lado, cod_imovel,
                                   string_agg(md5(concat_ws('|', status_imovel, condicao, area, geometria)), ','
                                              ORDER BY md5(concat_ws('|', status_imovel, condicao, area, geometria))) AS h
                            FROM (SELECT 'a' AS lado, * FROM a UNION ALL SELECT 'b', * FROM b)
                            SEMI JOIN rep USING (cod_imovel) GROUP BY ALL)
            SELECT cod_imovel, {datas}, 'entrada', NULL, NULL FROM ub ANTI JOIN ua USING (cod_imovel)
            UNION ALL
            SELECT cod_imovel, {datas}, 'saida', NULL, NULL FROM ua ANTI JOIN ub USING (cod_imovel)
            UNION ALL
            SELECT cod_imovel, {datas}, campo,
                   CASE WHEN campo <> 'geometria' THEN la.valor END,
                   CASE WHEN campo <> 'geometria' THEN lb.valor END
            FROM la JOIN lb USING (cod_imovel, campo) WHERE la.valor IS DISTINCT FROM lb.valor
            UNION ALL
            SELECT cod_imovel, {datas}, 'registros_repetidos', NULL, NULL
            FROM rep LEFT JOIN (FROM hashes WHERE lado = 'a') ha USING (cod_imovel)
                     LEFT JOIN (FROM hashes WHERE lado = 'b') hb USING (cod_imovel)
            WHERE ha.h IS DISTINCT FROM hb.h""")
    con.execute(f"""COPY (SELECT * FROM mudanca ORDER BY data_para, cod_imovel, campo)
        TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
    return con.execute("SELECT count(*) FROM mudanca").fetchone()[0]
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest -q`
Esperado: 16 passed.

O DuckDB 2.0 só aceita `INCLUDE NULLS` na sintaxe padrão (`FROM t UNPIVOT INCLUDE NULLS (valor FOR campo IN (…))`); a simplificada (`UNPIVOT INCLUDE NULLS t ON …`) dá erro de sintaxe.

- [ ] **Passo 5: commit** (com autorização)

```bash
git add data-pipeline/build.py data-pipeline/test_build.py
git commit -m "Build: tabela de mudanças entre fotografias"
```

---

### Tarefa 5: dicionário, manifesto, PMTiles e linha de comando

**Arquivos:**
- Criar: `data-pipeline/dicionario.py`
- Modificar: `data-pipeline/build.py`, `data-pipeline/test_build.py`, `.gitignore`

- [ ] **Passo 1: escrever os testes que falham**

Acrescentar ao fim de `data-pipeline/test_build.py`:

```python
def test_build_completo_gera_pacote_dicionario_e_manifesto(tmp_path):
    import hashlib
    import shutil

    pasta = tmp_path / "coletas"
    pasta.mkdir()
    shutil.copy(AMOSTRA, pasta / AMOSTRA.name)
    pub = tmp_path / "publico"
    build.build(pasta, pub)

    assert sorted(p.relative_to(pub).as_posix() for p in pub.rglob("*") if p.is_file()) == [
        "dicionario.json", "manifesto.json", "rr/imoveis.parquet", "rr/mudancas.parquet",
        "rr/sobreposicoes.parquet"]

    dic = json.loads((pub / "dicionario.json").read_text(encoding="utf-8"))
    assert {"cod_imovel", "condicao", "geometry", "geometria_corrigida", "bbox"} <= set(dic["campos"])
    assert {"imoveis.parquet", "sobreposicoes.parquet", "mudancas.parquet"} <= set(dic["arquivos"])
    rr = dic["por_uf"]["rr"]
    assert sum(rr["condicao"].values()) == 210 and "Aguardando análise" in rr["condicao"]
    assert set(rr["status_imovel"]) == {"AT", "PE", "SU", "CA"}
    assert {d["chave"]: d["imoveis"] for d in rr["divergencias"]} == {
        "cod_imovel_repetido": 0, "municipio_do_codigo_diferente": 48,
        "geometria_invalida_corrigida": 8, "area_declarada_diverge_5pct": 0}

    man = json.loads((pub / "manifesto.json").read_text(encoding="utf-8"))
    assert man["ufs"]["rr"]["fotografias"] == [{
        "data": "2026-12-08", "release": "fotografia-rr-2026-12-08", "imoveis": 210,
        "sha256": hashlib.sha256(AMOSTRA.read_bytes()).hexdigest()}]
    assert {k: man["ufs"]["rr"][k] for k in ("imoveis", "geometrias_corrigidas", "sobreposicoes", "mudancas")} \
        == {"imoveis": 210, "geometrias_corrigidas": 8, "sobreposicoes": 45, "mudancas": 0}
    assert set(man["arquivos"]) == {"dicionario.json", "rr/imoveis.parquet", "rr/mudancas.parquet",
                                    "rr/sobreposicoes.parquet"}
    for nome, info in man["arquivos"].items():
        assert info["sha256"] == hashlib.sha256((pub / nome).read_bytes()).hexdigest()


def docker_ativo():
    import subprocess
    try:
        return subprocess.run(["docker", "info"], capture_output=True).returncode == 0
    except FileNotFoundError:
        return False


@pytest.mark.skipif(not docker_ativo(), reason="Docker parado: PMTiles é provado no CI")
def test_pmtiles(con, tmp_path):
    build.imoveis(con, AMOSTRA, tmp_path / "imoveis.parquet")
    build.sobreposicoes(con, tmp_path / "sobreposicoes.parquet")
    destino = tmp_path / "imoveis.pmtiles"
    build.pmtiles(con, destino)
    assert destino.read_bytes()[:7] == b"PMTiles"
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_build.py -v`
Esperado: `test_build_completo…` falha com `AttributeError: module 'build' has no attribute 'build'`. `test_pmtiles` aparece como SKIPPED com o Docker parado, ou falha com `AttributeError` se o Docker estiver rodando.

- [ ] **Passo 3: textos fixos do dicionário**

`data-pipeline/dicionario.py`:

```python
"""Textos fixos do dicionario.json. Valores e divergências medidos entram no build."""

CAMPOS = {
    "id_feicao": "Identificador da feição no WFS do Sicar (ex.: sicar_imoveis_rr.14102374). Único em cada fotografia.",
    "cod_imovel": "Código do imóvel no CAR (número do recibo de inscrição): UF-código IBGE do município-hash. "
                  "Não é garantido único na base nacional.",
    "status_imovel": "Situação do cadastro: AT ativo, PE pendente, SU suspenso, CA cancelado.",
    "dat_criacao": "Data e hora da inscrição no CAR, em UTC.",
    "area": "Área do imóvel declarada no Sicar, em hectares.",
    "condicao": "Etapa da análise do cadastro, como texto do Sicar. Os valores encontrados estão em por_uf.",
    "uf": "Sigla da UF.",
    "municipio": "Nome do município.",
    "cod_municipio_ibge": "Código IBGE do município, 7 dígitos.",
    "m_fiscal": "Área do imóvel em módulos fiscais.",
    "tipo_imovel": "IRU imóvel rural; AST assentamento de reforma agrária; PCT território de povos e comunidades "
                   "tradicionais.",
    "geometry": "Perímetro do imóvel, Polygon ou MultiPolygon em lon/lat (OGC:CRS84). Geometrias inválidas no "
                "Sicar são corrigidas com ST_MakeValid.",
    "geometria_corrigida": "true quando a geometria publicada pelo Sicar era inválida e foi corrigida aqui.",
    "bbox": "Retângulo envolvente (xmin, ymin, xmax, ymax), declarado como covering do GeoParquet 1.1: "
            "permite filtrar por região lendo só os trechos necessários do arquivo.",
}

ARQUIVOS = {
    "imoveis.parquet": "Última fotografia da UF, um imóvel por linha, ordenada pela curva de Hilbert "
                       "(imóveis próximos ficam próximos no arquivo).",
    "sobreposicoes.parquet": "Pares de imóveis com área em comum maior que zero (cod_imovel_a < cod_imovel_b, "
                             "area_ha calculada em EPSG:5880). Só encostar não conta. Áreas abaixo de 0,01 ha "
                             "costumam ser ruído de digitalização.",
    "mudancas.parquet": "Diferenças entre fotografias semanais consecutivas: cod_imovel, data_de, data_para, campo, "
                        "valor_de, valor_para. campo é entrada, saida, status_imovel, condicao, area, geometria "
                        "ou registros_repetidos (código que aparece mais de uma vez; comparado como conjunto).",
    "imoveis.pmtiles": "Tiles vetoriais da camada imoveis para o mapa (cod_imovel, status_imovel, condicao, area, "
                       "n_sobreposicoes).",
    "manifesto.json": "Fotografias usadas, contagens e sha256 de cada arquivo publicado.",
}

FONTE = {
    "wfs": "https://geoserver.car.gov.br/geoserver/sicar/wfs",
    "camada": "sicar:sicar_imoveis_<uf>",
    "frequencia": "semanal (segunda-feira), uma chamada por vez, com pausa entre chamadas",
}

# Download público em zip (consultapublica.car.gov.br): mesmo conteúdo, outros nomes.
DOWNLOAD_PUBLICO = {
    "nomes": {"cod_imovel": "cod_imovel", "status_imovel": "ind_status", "dat_criacao": "dat_criaca",
              "area": "num_area", "condicao": "des_condic", "uf": "cod_estado", "municipio": "municipio",
              "m_fiscal": "mod_fiscal", "tipo_imovel": "ind_tipo"},
    "diferencas": [
        "O zip traz dat_atuali (data de atualização); o WFS não traz.",
        "No zip o texto vem sem acentos (latin1, sem .cpg); no WFS vem com acentos.",
        "O zip exige captcha; o WFS não.",
    ],
}
```

- [ ] **Passo 4: medidas, manifesto, PMTiles e CLI**

Em `data-pipeline/build.py`, trocar o bloco de importações por:

```python
import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path

import duckdb

import dicionario
```

E acrescentar ao fim do arquivo:

```python
NOME = re.compile(r"fotografia_([a-z]{2})_(\d{4}-\d{2}-\d{2})\.parquet$")


def fotografias(pasta):
    """{uf: [(data, caminho)]} em ordem de data."""
    por_uf = {}
    for p in sorted(pasta.glob("fotografia_*.parquet")):
        if m := NOME.search(p.name):
            por_uf.setdefault(m[1], []).append((date.fromisoformat(m[2]), p))
    return por_uf


def medir(con):
    """Valores reais e divergências da fotografia carregada na tabela `imovel`."""
    def contagem(col):
        return dict(con.execute(f"SELECT {col}, count(*) FROM imovel GROUP BY 1 ORDER BY 2 DESC").fetchall())

    rep, prefixo, invalidas, area = con.execute(f"""SELECT
        count(*) - count(DISTINCT cod_imovel),
        count(*) FILTER (split_part(cod_imovel, '-', 2) <> CAST(cod_municipio_ibge AS VARCHAR)),
        count(*) FILTER (geometria_corrigida),
        count(*) FILTER (abs({AREA_HA.format(g='geometry')} - area) > 0.05 * area)
        FROM imovel""").fetchone()
    return {
        "status_imovel": contagem("status_imovel"),
        "condicao": contagem("condicao"),
        "tipo_imovel": contagem("tipo_imovel"),
        "divergencias": [
            {"chave": "cod_imovel_repetido", "imoveis": rep,
             "descricao": "Linhas a mais com cod_imovel que já apareceu. Mantidas como vieram."},
            {"chave": "municipio_do_codigo_diferente", "imoveis": prefixo,
             "descricao": "O município embutido em cod_imovel difere de cod_municipio_ibge. Mantido como veio."},
            {"chave": "geometria_invalida_corrigida", "imoveis": invalidas,
             "descricao": "Geometria inválida no Sicar, corrigida com ST_MakeValid (coluna geometria_corrigida)."},
            {"chave": "area_declarada_diverge_5pct", "imoveis": area,
             "descricao": "area declarada difere mais de 5% da área calculada da geometria em EPSG:5880."},
        ],
    }


def pmtiles(con, destino):
    """Tiles da tabela `imovel` via tippecanoe em container (sem build nativo no Windows)."""
    imagem = "inovacar-tippecanoe"
    pasta_dockerfile = Path(__file__).parent
    subprocess.run(["docker", "build", "-q", "-t", imagem, "-f",
                    str(pasta_dockerfile / "tippecanoe.Dockerfile"), str(pasta_dockerfile)], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        entrada = Path(tmp) / "imoveis.geojsonl"
        con.execute(f"""COPY (
            SELECT i.cod_imovel, i.status_imovel, i.condicao, i.area,
                   coalesce(n.n, 0) AS n_sobreposicoes, i.geometry
            FROM imovel i LEFT JOIN (
                SELECT cod, count(*) AS n FROM (SELECT cod_imovel_a AS cod FROM sobreposicao
                                                UNION ALL SELECT cod_imovel_b FROM sobreposicao)
                GROUP BY cod) n ON n.cod = i.cod_imovel
            ) TO '{entrada.as_posix()}' WITH (FORMAT GDAL, DRIVER 'GeoJSONSeq')""")
        subprocess.run(["docker", "run", "--rm", "-v", f"{Path(tmp).resolve()}:/tiles", imagem,
                        "tippecanoe", "-o", "/tiles/imoveis.pmtiles", "--force", "-zg",
                        "--drop-densest-as-needed", "--extend-zooms-if-still-dropping",
                        "-l", "imoveis", "/tiles/imoveis.geojsonl"], check=True)
        destino.write_bytes((Path(tmp) / "imoveis.pmtiles").read_bytes())


def sha256(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def build(pasta, saida, tiles=False):
    por_uf = fotografias(pasta)
    if not por_uf:
        raise SystemExit(f"nenhuma fotografia_<uf>_<aaaa-mm-dd>.parquet em {pasta}")
    con = conectar()
    dic = {"fonte": dicionario.FONTE, "campos": dicionario.CAMPOS, "arquivos": dicionario.ARQUIVOS,
           "download_publico": dicionario.DOWNLOAD_PUBLICO, "por_uf": {}}
    manifesto = {"gerado_em": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                 "fonte": dicionario.FONTE["wfs"], "ufs": {}}
    for uf, fotos in por_uf.items():
        d = saida / uf
        d.mkdir(parents=True, exist_ok=True)
        corrigidas = imoveis(con, fotos[-1][1], d / "imoveis.parquet")
        n_sob = sobreposicoes(con, d / "sobreposicoes.parquet")
        n_mud = mudancas(con, fotos, d / "mudancas.parquet")
        dic["por_uf"][uf] = medir(con)
        if tiles:
            pmtiles(con, d / "imoveis.pmtiles")
        manifesto["ufs"][uf] = {
            "fotografias": [{"data": data.isoformat(), "release": f"fotografia-{uf}-{data}",
                             "imoveis": con.execute(f"SELECT count(*) FROM '{f.as_posix()}'").fetchone()[0],
                             "sha256": sha256(f)} for data, f in fotos],
            "ultima": fotos[-1][0].isoformat(),
            "imoveis": con.execute("SELECT count(*) FROM imovel").fetchone()[0],
            "geometrias_corrigidas": corrigidas, "sobreposicoes": n_sob, "mudancas": n_mud,
        }
    (saida / "dicionario.json").write_text(json.dumps(dic, ensure_ascii=False, indent=2), encoding="utf-8")
    manifesto["arquivos"] = {p.relative_to(saida).as_posix(): {"bytes": p.stat().st_size, "sha256": sha256(p)}
                             for p in sorted(saida.rglob("*")) if p.is_file() and p.name != "manifesto.json"}
    (saida / "manifesto.json").write_text(json.dumps(manifesto, ensure_ascii=False, indent=2), encoding="utf-8")
    for uf, m in manifesto["ufs"].items():
        print(f"{uf}: {m['imoveis']} imóveis, {m['sobreposicoes']} sobreposições, {m['mudancas']} mudanças, "
              f"{len(m['fotografias'])} fotografias -> {saida / uf}")


if __name__ == "__main__":
    raiz = Path(__file__).parent.parent
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--fotografias", type=Path, default=raiz / "coletas")
    p.add_argument("--saida", type=Path, default=raiz / "publico")
    p.add_argument("--tiles", action="store_true", help="gera <uf>/imoveis.pmtiles via Docker + tippecanoe")
    a = p.parse_args()
    build(a.fotografias, a.saida, a.tiles)
```

Acrescentar ao fim de `.gitignore`:

```
publico/
```

- [ ] **Passo 5: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest -q`
Esperado: 17 passed, 1 skipped (o PMTiles, com o Docker parado).

- [ ] **Passo 6: build da fotografia real de RR**

Rodar: `.venv/Scripts/python data-pipeline/build.py`
Esperado: `rr: 30380 imóveis, 54038 sobreposições, 0 mudanças, 1 fotografias -> …publico\rr` em menos de 1 minuto.

Conferir os tamanhos com `ls -la publico/rr` e ler `publico/manifesto.json`. Esperado: `geometrias_corrigidas` = 8, `imoveis.parquet` com alguns MB.

- [ ] **Passo 7: commit** (com autorização)

```bash
git add data-pipeline/build.py data-pipeline/dicionario.py data-pipeline/test_build.py .gitignore
git commit -m "Build: dicionário de dados, manifesto, PMTiles e linha de comando"
```

---

### Tarefa 6: Action de publicação no Pages

**Arquivos:**
- Criar: `.github/workflows/publicar.yml`

- [ ] **Passo 1: conferir as versões atuais das actions de Pages**

Rodar: `for a in upload-pages-artifact deploy-pages checkout setup-python; do gh api repos/actions/$a/releases/latest --jq '.tag_name'; done`
Usar a versão maior de cada uma (ex.: `v4.0.1` → `@v4`) no workflow abaixo, se for diferente da escrita.

- [ ] **Passo 2: escrever o workflow**

`.github/workflows/publicar.yml`:

```yaml
name: Publicar pacote estático

on:
  workflow_run:
    workflows: ["Fotografia semanal do CAR"]
    types: [completed]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  publicar:
    if: github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 60
    environment:
      name: github-pages
      url: ${{ steps.deploy.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
      - run: pip install -r data-pipeline/requirements.txt
      - name: Baixar todas as fotografias
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          mkdir -p coletas
          for tag in $(gh release list --limit 1000 --json tagName --jq '.[].tagName | select(startswith("fotografia-"))'); do
            gh release download "$tag" -D coletas --pattern 'fotografia_*.parquet'
          done
          ls -la coletas
      - name: Build
        run: python data-pipeline/build.py --fotografias coletas --saida publico --tiles
      - uses: actions/upload-pages-artifact@v3
        with:
          path: publico
      - id: deploy
        uses: actions/deploy-pages@v4
```

- [ ] **Passo 3: validar a sintaxe**

Rodar: `.venv/Scripts/python -c "import yaml; d = yaml.safe_load(open('.github/workflows/publicar.yml', encoding='utf-8')); print(d[True]['workflow_run']['workflows'], [s.get('name', s.get('uses')) for s in d['jobs']['publicar']['steps']])"`
Esperado: `['Fotografia semanal do CAR']` e os 7 passos.

- [ ] **Passo 4: commit** (com autorização)

```bash
git add .github/workflows/publicar.yml
git commit -m "Action: publica o pacote estático no GitHub Pages depois de cada coleta"
```

---

### Tarefa 7: publicar e provar a leitura remota

Envolve push, ligar o Pages no repositório e disparar a Action: **pedir autorização ao Juliano antes**.

- [ ] **Passo 1: push**

Rodar: `git push origin main`

- [ ] **Passo 2: ligar o Pages com origem "GitHub Actions"**

Rodar: `gh api -X POST repos/juliano-sabio/inovacar-dpg/pages -f build_type=workflow`
Esperado: JSON com `"html_url": "https://juliano-sabio.github.io/inovacar-dpg/"`. Se responder 409, o Pages já existe: conferir `build_type` com `gh api repos/juliano-sabio/inovacar-dpg/pages --jq .build_type`.

- [ ] **Passo 3: disparar e acompanhar**

Rodar: `gh workflow run publicar.yml && sleep 10 && gh run watch $(gh run list --workflow publicar.yml --limit 1 --json databaseId --jq '.[0].databaseId') --exit-status`
Esperado: sucesso. O build do tippecanoe compila do zero na primeira vez, então são alguns minutos a mais.

- [ ] **Passo 4: provar HTTP Range, CORS e o PMTiles**

Rodar:

```bash
u=https://juliano-sabio.github.io/inovacar-dpg
curl -sS -o /dev/null -w "%{http_code} %{size_download}\n" -r 0-99 $u/rr/imoveis.parquet
curl -sSI -H "Origin: https://exemplo.org" $u/rr/imoveis.parquet | grep -i -E "access-control-allow-origin|content-length|accept-ranges"
curl -sS -r 0-6 $u/rr/imoveis.pmtiles; echo
curl -sS $u/manifesto.json | head -c 400; echo
```

Esperado:
- `206 100`: a resposta parcial veio com só 100 bytes;
- `access-control-allow-origin: *`;
- `PMTiles`;
- o manifesto com `rr`.

- [ ] **Passo 5: consulta remota com DuckDB, lendo só o necessário**

Rodar:

```bash
.venv/Scripts/python -c "
import duckdb; c = duckdb.connect(); c.sql('INSTALL httpfs; LOAD httpfs; LOAD spatial')
u = 'https://juliano-sabio.github.io/inovacar-dpg/rr/imoveis.parquet'
print(c.execute(f\"SELECT count(*), count(*) FILTER (status_imovel = 'AT') FROM '{u}'\").fetchall())
print(c.execute(f\"SELECT count(*) FROM '{u}' WHERE bbox.xmin > -60.8 AND bbox.xmax < -60.6 AND bbox.ymin > 2.7 AND bbox.ymax < 2.9\").fetchall())"
```

Esperado: `[(30380, 22725)]` e uma contagem de imóveis perto de Boa Vista. A medida de bytes trafegados fica para o plano de benchmark.
