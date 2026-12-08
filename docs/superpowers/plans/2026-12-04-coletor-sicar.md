# Coletor de fotografias do Sicar — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: usar superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** gravar toda semana uma fotografia completa e verificada dos imóveis do CAR de Roraima, lida do WFS público do Sicar, e publicá-la como asset de um GitHub Release.

**Arquitetura:** um script Python (`data-pipeline/coletar.py`) pagina o WFS uma chamada por vez, verifica a contagem contra o `numberMatched` e grava um GeoParquet. Uma GitHub Action semanal roda o script e cria o Release `fotografia-rr-<data>`. Este é o subsistema 1 de 5 da spec `docs/superpowers/specs/2026-12-04-car-sem-servidor-design.md`. Build, API, portal e benchmark terão planos próprios.

**Stack:** Python 3.12, biblioteca padrão (`urllib`, `json`, `re`), DuckDB 2.0 com extensão `spatial`, pytest, GitHub Actions, `gh` CLI.

---

## Fatos medidos sobre a fonte (04/12/2026)

- Endpoint: `https://geoserver.car.gov.br/geoserver/sicar/wfs`, camada `sicar:sicar_imoveis_rr`, 30.366 feições, sem captcha.
- `resultType=hits` devolve XML com `numberMatched="30366"`.
- `outputFormat=application/json` + `srsName=urn:ogc:def:crs:OGC:1.3:CRS84` devolve GeoJSON em lon/lat. Cada feição tem `id` único (ex.: `sicar_imoveis_rr.14102374`). Os acentos vêm corretos ("Aguardando análise").
- Uma página de 1.000 feições leva de 40 a 60 s, com ou sem `sortBy`. A fotografia completa de RR leva cerca de 25 min.
- `cod_imovel` não é único. Por isso a ordenação estável não garante páginas disjuntas, e a coleta confere os `id` distintos.
- No DuckDB 2.0, ler `TIMESTAMPTZ` no Python exige `tzdata`. Guardamos `dat_criacao` como `TIMESTAMP` em UTC (`CAST(x AS TIMESTAMPTZ) AT TIME ZONE 'UTC'`).

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `data-pipeline/coletar.py` (criar) | contar, paginar, validar e gravar a fotografia; CLI |
| `data-pipeline/test_coletar.py` (criar) | testes com transporte falso; não toca a rede |
| `.github/workflows/coletar.yml` (criar) | agenda semanal + disparo manual; publica o Release |

Todos os comandos rodam a partir da raiz do repositório (`F:\simplica-CAR`), com o venv já existente em `.venv` (Python 3.12, `duckdb` e `pytest` instalados).

---

### Tarefa 1: contagem e bloqueio

**Arquivos:**
- Criar: `data-pipeline/coletar.py`
- Criar: `data-pipeline/test_coletar.py`

- [ ] **Passo 1: escrever os testes que falham**

`data-pipeline/test_coletar.py`:

```python
import json
import re
from urllib.parse import parse_qs, urlparse

import pytest

import coletar


def feicao(i):
    return {
        "type": "Feature",
        "id": f"sicar_imoveis_rr.{i}",
        "geometry": {"type": "MultiPolygon", "coordinates": [[[[-61.7, 3.7], [-61.6, 3.7], [-61.6, 3.8], [-61.7, 3.7]]]]},
        "properties": {
            "cod_imovel": f"RR-1400100-{i:032X}", "status_imovel": "AT",
            "dat_criacao": "2025-04-30T14:20:19.710Z", "area": 5.3555,
            "condicao": "Aguardando análise", "uf": "RR", "municipio": "Boa Vista",
            "cod_municipio_ibge": 1400100, "m_fiscal": 0.0669, "tipo_imovel": "IRU",
        },
    }


class Fonte:
    """Transporte falso: anuncia `total` feições e serve páginas a partir de startIndex."""

    def __init__(self, total, status_por_chamada=None, perder=0, repetir=False):
        self.total = total
        self.status = status_por_chamada or {}
        self.perder = perder          # feições a menos na última página
        self.repetir = repetir        # devolve sempre a primeira página
        self.urls = []

    def __call__(self, url):
        self.urls.append(url)
        n = len(self.urls)
        if n in self.status:
            return self.status[n], b"Acesso negado" if self.status[n] == 403 else b"erro"
        q = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
        if q.get("resultType") == "hits":
            return 200, f'<wfs:FeatureCollection numberMatched="{self.total}" numberReturned="0"/>'.encode()
        inicio = 0 if self.repetir else int(q["startIndex"])
        fim = min(inicio + int(q["count"]), self.total)
        if fim == self.total:
            fim -= self.perder
        corpo = {"type": "FeatureCollection", "features": [feicao(i) for i in range(inicio, fim)]}
        return 200, json.dumps(corpo).encode()


def sem_pausa(_):
    pass


def test_contar_le_number_matched():
    assert coletar.contar("rr", Fonte(30366)) == 30366


def test_contar_para_em_403():
    with pytest.raises(coletar.FonteBloqueada):
        coletar.contar("rr", Fonte(10, status_por_chamada={1: 403}))


def test_contar_para_em_429():
    with pytest.raises(coletar.FonteBloqueada):
        coletar.contar("rr", Fonte(10, status_por_chamada={1: 429}))
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: erro de coleta `ModuleNotFoundError: No module named 'coletar'`.

- [ ] **Passo 3: implementação mínima**

`data-pipeline/coletar.py`:

```python
"""Coleta uma fotografia completa dos imóveis do CAR de uma UF no WFS público do Sicar.

Uma chamada por vez, com pausa entre chamadas e teto de chamadas. Para no primeiro
401/403/429 sem tentar de novo. A fotografia só é gravada se o número de feições
distintas bater com o numberMatched anunciado pelo WFS.

    python coletar.py --uf rr --saida ../coletas
"""
import re
import urllib.error
import urllib.parse
import urllib.request

WFS = "https://geoserver.car.gov.br/geoserver/sicar/wfs"
USER_AGENT = "inovacar-dpg-coletor/0.1 (+https://github.com/juliano-sabio/inovacar-dpg)"


class FonteBloqueada(Exception):
    """O Sicar recusou o acesso: parar e não insistir."""


class ColetaIncompleta(Exception):
    """A fotografia não pode ser publicada como completa."""


def http(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def _url(uf, **extra):
    q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature",
         "typeNames": f"sicar:sicar_imoveis_{uf.lower()}", **extra}
    return f"{WFS}?{urllib.parse.urlencode(q)}"


def _chamar(transporte, url):
    status, corpo = transporte(url)
    if status in (401, 403, 429) or b"Acesso negado" in corpo[:2000]:
        raise FonteBloqueada(f"HTTP {status} em {url}")
    if status >= 400:
        raise ColetaIncompleta(f"HTTP {status} em {url}")
    return corpo


def contar(uf, transporte=http):
    corpo = _chamar(transporte, _url(uf, resultType="hits"))
    m = re.search(rb'numberMatched="(\d+)"', corpo)
    if not m:
        raise ColetaIncompleta("resposta sem numberMatched")
    return int(m.group(1))
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: 3 passed.

- [ ] **Passo 5: commit**

```bash
git add data-pipeline/coletar.py data-pipeline/test_coletar.py
git commit -m "Coletor: contagem no WFS do Sicar e parada em bloqueio"
```

---

### Tarefa 2: paginação validada

**Arquivos:**
- Modificar: `data-pipeline/coletar.py`
- Modificar: `data-pipeline/test_coletar.py`

- [ ] **Passo 1: escrever os testes que falham**

Acrescentar ao fim de `data-pipeline/test_coletar.py`:

```python
def test_coletar_pagina_ate_o_total():
    fonte = Fonte(2500)
    pausas = []
    feicoes = coletar.coletar("rr", fonte, dormir=pausas.append, intervalo=5)
    assert len(feicoes) == 2500
    assert len(fonte.urls) == 1 + 3            # 1 contagem + 3 páginas de 1000
    assert pausas == [5, 5, 5]                 # pausa antes de cada página
    paginas = [parse_qs(urlparse(u).query) for u in fonte.urls[1:]]
    assert [p["startIndex"][0] for p in paginas] == ["0", "1000", "2000"]
    assert all(p["sortBy"][0] == "cod_imovel" for p in paginas)
    assert all(p["srsName"][0] == "urn:ogc:def:crs:OGC:1.3:CRS84" for p in paginas)


def test_coletar_para_em_403_no_meio():
    fonte = Fonte(2500, status_por_chamada={3: 403})
    with pytest.raises(coletar.FonteBloqueada):
        coletar.coletar("rr", fonte, dormir=sem_pausa)
    assert len(fonte.urls) == 3                # não tentou de novo


def test_coletar_recusa_contagem_menor():
    with pytest.raises(coletar.ColetaIncompleta, match="2499"):
        coletar.coletar("rr", Fonte(2500, perder=1), dormir=sem_pausa)


def test_coletar_recusa_paginas_repetidas():
    # mesma quantidade de feições, mas ids repetidos: paginação instável
    with pytest.raises(coletar.ColetaIncompleta, match="distintas"):
        coletar.coletar("rr", Fonte(2000, repetir=True), dormir=sem_pausa)


def test_coletar_respeita_teto_de_chamadas():
    fonte = Fonte(5000)
    with pytest.raises(coletar.ColetaIncompleta, match="teto"):
        coletar.coletar("rr", fonte, dormir=sem_pausa, teto=3)
    assert len(fonte.urls) == 1                # só contou; não começou a paginar
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: os 5 testes novos falham com `AttributeError: module 'coletar' has no attribute 'coletar'`; os 3 antigos passam.

- [ ] **Passo 3: implementação mínima**

Em `data-pipeline/coletar.py`, trocar a linha `import re` por:

```python
import json
import re
import time
```

Acrescentar, logo abaixo de `USER_AGENT = ...`:

```python
POR_PAGINA = 1000
```

E acrescentar ao fim do arquivo:

```python
def coletar(uf, transporte=http, dormir=time.sleep, intervalo=5.0, teto=200):
    total = contar(uf, transporte)
    paginas = -(-total // POR_PAGINA)
    if paginas > teto:
        raise ColetaIncompleta(f"{paginas} páginas passam do teto de {teto} chamadas")
    feicoes = []
    for i in range(paginas):
        dormir(intervalo)
        corpo = _chamar(transporte, _url(
            uf, outputFormat="application/json", srsName="urn:ogc:def:crs:OGC:1.3:CRS84",
            sortBy="cod_imovel", count=POR_PAGINA, startIndex=i * POR_PAGINA))
        feicoes += json.loads(corpo)["features"]
    if len(feicoes) != total:
        raise ColetaIncompleta(f"{len(feicoes)} feições recebidas, o WFS anunciou {total}")
    if len({f["id"] for f in feicoes}) != total:
        raise ColetaIncompleta("feições distintas não batem com o total: paginação instável")
    return feicoes
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: 8 passed.

- [ ] **Passo 5: commit**

```bash
git add data-pipeline/coletar.py data-pipeline/test_coletar.py
git commit -m "Coletor: paginação com pausa, teto e verificação de completude"
```

---

### Tarefa 3: gravar a fotografia em GeoParquet

**Arquivos:**
- Modificar: `data-pipeline/coletar.py`
- Modificar: `data-pipeline/test_coletar.py`

- [ ] **Passo 1: escrever o teste que falha**

Acrescentar ao fim de `data-pipeline/test_coletar.py`:

```python
def test_gravar_preserva_campos_tipos_e_acentos(tmp_path):
    import duckdb

    sem_geometria = feicao(2) | {"geometry": None}
    destino = tmp_path / "fotografia_rr_2026-12-07.parquet"
    coletar.gravar([feicao(1), feicao(0), sem_geometria], destino)

    con = duckdb.connect()
    con.sql("LOAD spatial")
    linhas = con.execute(
        f"SELECT id_feicao, cod_imovel, condicao, area, dat_criacao, typeof(dat_criacao), "
        f"typeof(geometry), geometry IS NULL FROM '{destino.as_posix()}'").fetchall()
    assert [l[0] for l in linhas] == ["sicar_imoveis_rr.0", "sicar_imoveis_rr.1", "sicar_imoveis_rr.2"]  # ordenado
    assert linhas[0][2] == "Aguardando análise"
    assert linhas[0][3] == 5.3555
    assert str(linhas[0][4]) == "2025-04-30 14:20:19.710000"
    assert linhas[0][5] == "TIMESTAMP"
    assert linhas[0][6].startswith("GEOMETRY")
    assert [l[7] for l in linhas] == [False, False, True]
    colunas = [c[0] for c in con.execute(f"DESCRIBE SELECT * FROM '{destino.as_posix()}'").fetchall()]
    assert colunas == ["id_feicao", "cod_imovel", "status_imovel", "dat_criacao", "area", "condicao", "uf",
                       "municipio", "cod_municipio_ibge", "m_fiscal", "tipo_imovel", "geometry"]
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: `test_gravar_preserva_campos_tipos_e_acentos` falha com `AttributeError: module 'coletar' has no attribute 'gravar'`.

- [ ] **Passo 3: implementação mínima**

Em `data-pipeline/coletar.py`, acrescentar `import duckdb` depois de `import urllib.request`, e ao fim do arquivo:

```python
def gravar(feicoes, destino):
    """GeoParquet sem CRS declarado = OGC:CRS84 (lon/lat), que é o que pedimos ao WFS."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.sql("INSTALL spatial; LOAD spatial")
    con.execute("CREATE TABLE f(id_feicao VARCHAR, p VARCHAR, g VARCHAR)")
    con.executemany("INSERT INTO f VALUES (?, ?, ?)", [
        (f["id"], json.dumps(f["properties"], ensure_ascii=False),
         json.dumps(f["geometry"]) if f["geometry"] else None) for f in feicoes])
    con.sql(f"""COPY (
        SELECT id_feicao,
               p->>'cod_imovel' AS cod_imovel,
               p->>'status_imovel' AS status_imovel,
               CAST(p->>'dat_criacao' AS TIMESTAMPTZ) AT TIME ZONE 'UTC' AS dat_criacao,
               CAST(p->>'area' AS DOUBLE) AS area,
               p->>'condicao' AS condicao,
               p->>'uf' AS uf,
               p->>'municipio' AS municipio,
               CAST(p->>'cod_municipio_ibge' AS INTEGER) AS cod_municipio_ibge,
               CAST(p->>'m_fiscal' AS DOUBLE) AS m_fiscal,
               p->>'tipo_imovel' AS tipo_imovel,
               ST_GeomFromGeoJSON(g) AS geometry
        FROM f ORDER BY id_feicao
    ) TO '{destino.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)""")
```

- [ ] **Passo 4: rodar e ver passar**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest test_coletar.py -v`
Esperado: 9 passed.

Observação: `ORDER BY id_feicao` ordena texto, então `sicar_imoveis_rr.10` vem antes de `sicar_imoveis_rr.2`. O teste usa 0, 1, 2 e não depende disso. A ordem física da fotografia não importa: o build reordena por Hilbert.

- [ ] **Passo 5: commit**

```bash
git add data-pipeline/coletar.py data-pipeline/test_coletar.py
git commit -m "Coletor: grava fotografia em GeoParquet"
```

---

### Tarefa 4: linha de comando e primeira fotografia real

**Arquivos:**
- Modificar: `data-pipeline/coletar.py`
- Modificar: `.gitignore`

- [ ] **Passo 1: acrescentar a CLI**

Em `data-pipeline/coletar.py`, acrescentar ao topo das importações:

```python
import argparse
from datetime import datetime, timezone
from pathlib import Path
```

E ao fim do arquivo:

```python
if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--uf", required=True)
    p.add_argument("--saida", type=Path, default=Path(__file__).parent.parent / "coletas")
    p.add_argument("--intervalo", type=float, default=5.0, help="segundos entre chamadas")
    a = p.parse_args()
    uf = a.uf.lower()
    data = datetime.now(timezone.utc).date().isoformat()
    inicio = time.monotonic()
    feicoes = coletar(uf, intervalo=a.intervalo)
    destino = a.saida / f"fotografia_{uf}_{data}.parquet"
    gravar(feicoes, destino)
    print(f"{len(feicoes)} feições em {time.monotonic() - inicio:.0f}s -> {destino}")
```

- [ ] **Passo 2: ignorar a pasta de coletas**

Acrescentar ao fim de `.gitignore`:

```
coletas/
```

- [ ] **Passo 3: rodar os testes de novo**

Rodar: `cd data-pipeline && ../.venv/Scripts/python -m pytest -q`
Esperado: 10 passed (9 de `test_coletar.py` + 1 de `test_pipeline.py`).

- [ ] **Passo 4: coletar RR de verdade (cerca de 25 min, em segundo plano)**

Rodar: `.venv/Scripts/python data-pipeline/coletar.py --uf rr`
Esperado: uma linha `30366 feições em ~1500s -> ...coletas/fotografia_rr_<data>.parquet`. O número exato pode mudar se a base tiver sido atualizada; tem que bater com o `numberMatched` do dia, o que o próprio script garante.

Se sair `FonteBloqueada`, **parar e avisar o Juliano**. Não tentar de novo nem aumentar a frequência.

- [ ] **Passo 5: conferir a fotografia**

Rodar:

```bash
.venv/Scripts/python -c "
import duckdb, glob; c = duckdb.connect(); c.sql('LOAD spatial')
f = sorted(glob.glob('coletas/fotografia_rr_*.parquet'))[-1]
print(c.execute(f\"SELECT count(*), count(DISTINCT id_feicao), count(DISTINCT cod_imovel), count(*) FILTER (geometry IS NULL), min(dat_criacao), max(dat_criacao) FROM '{f}'\").fetchall())
print(c.execute(f\"SELECT status_imovel, count(*) FROM '{f}' GROUP BY 1 ORDER BY 2 DESC\").fetchall())
print(c.execute(f\"SELECT ST_XMin(ST_Extent_Agg(geometry)), ST_YMin(ST_Extent_Agg(geometry)), ST_XMax(ST_Extent_Agg(geometry)), ST_YMax(ST_Extent_Agg(geometry)) FROM '{f}'\").fetchall())"
```

Esperado:
- a contagem total é igual à de `id_feicao` distintos;
- os status AT, PE, SU e CA aparecem;
- a caixa envolvente fica dentro de Roraima: x entre −64,9 e −58,8; y entre −1,6 e 5,3.

- [ ] **Passo 6: commit**

```bash
git add data-pipeline/coletar.py .gitignore
git commit -m "Coletor: linha de comando; primeira fotografia de RR conferida"
```

---

### Tarefa 5: GitHub Action semanal

**Arquivos:**
- Criar: `.github/workflows/coletar.yml`

- [ ] **Passo 1: escrever o workflow**

`.github/workflows/coletar.yml`:

```yaml
name: Fotografia semanal do CAR

on:
  schedule:
    - cron: "0 9 * * 1"   # segunda-feira, 06:00 em Brasília
  workflow_dispatch:
    inputs:
      uf:
        description: UF a coletar
        default: rr

permissions:
  contents: write

jobs:
  coletar:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
      - run: pip install -r data-pipeline/requirements.txt
      - name: Coletar
        run: python data-pipeline/coletar.py --uf "${{ inputs.uf || 'rr' }}" --saida coletas
      - name: Publicar Release
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          f=$(ls coletas/fotografia_*.parquet)
          tag=$(basename "$f" .parquet | tr '_' '-')
          gh release create "$tag" "$f" --title "$tag" \
            --notes "Fotografia do WFS público do Sicar (sicar_imoveis). Coletada pelo workflow ${{ github.run_id }}."
```

- [ ] **Passo 2: validar a sintaxe localmente**

Rodar: `.venv/Scripts/python -c "import yaml" 2>/dev/null || uv pip install -q --python .venv pyyaml; .venv/Scripts/python -c "import yaml; d = yaml.safe_load(open('.github/workflows/coletar.yml')); print(list(d['jobs']['coletar']['steps'][-1]))"`
Esperado: `['name', 'env', 'run']`.

- [ ] **Passo 3: commit**

```bash
git add .github/workflows/coletar.yml
git commit -m "Action semanal: fotografia do CAR publicada como Release"
```

---

### Tarefa 6: publicar e provar que a Action funciona

Envolve `git push` e mudança visível no GitHub: **pedir autorização ao Juliano antes**.

- [ ] **Passo 1: push** (depois da autorização)

Rodar: `git push origin main`

- [ ] **Passo 2: disparar a Action manualmente**

Rodar: `gh workflow run coletar.yml -f uf=rr && sleep 10 && gh run list --workflow coletar.yml --limit 1`
Esperado: uma execução `in_progress`.

- [ ] **Passo 3: acompanhar até o fim (cerca de 25–30 min)**

Rodar: `gh run watch $(gh run list --workflow coletar.yml --limit 1 --json databaseId --jq '.[0].databaseId') --exit-status`
Esperado: sucesso, e `gh release list` mostra `fotografia-rr-<data>` com 1 asset.

Se falhar com `FonteBloqueada` ou timeout de conexão, o provável é o Sicar recusar IPs de fora do Brasil, já que os runners do GitHub ficam nos EUA. Nesse caso:
- não insistir;
- relatar ao Juliano;
- propor o plano B: o mesmo comando agendado no Agendador de Tarefas do Windows, com upload via `gh release create`.

- [ ] **Passo 4: conferir o asset publicado**

Rodar: `gh release download fotografia-rr-<data> -D /tmp/conferir && ls -la /tmp/conferir`
Esperado: o arquivo `.parquet` baixado, do mesmo porte da fotografia local (algumas dezenas de MB).
