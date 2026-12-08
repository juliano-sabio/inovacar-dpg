"""Carrega o pacote estático (URL do Pages ou pasta local) num DuckDB em memória."""
import hashlib
import json
import threading
import urllib.request
from pathlib import Path

import duckdb

PAGES = "https://juliano-sabio.github.io/inovacar-dpg"
TABELAS = ("imoveis", "sobreposicoes", "mudancas")


class Dados:
    def __init__(self, base):
        self.base = str(base).rstrip("/")
        self.remoto = self.base.startswith(("http://", "https://"))
        self._trava = threading.Lock()
        self._carregar(self._ler_manifesto())

    def _caminho(self, nome):
        return f"{self.base}/{nome}" if self.remoto else (Path(self.base) / nome).as_posix()

    def _ler_manifesto(self):
        if self.remoto:
            with urllib.request.urlopen(self._caminho("manifesto.json"), timeout=60) as r:
                return r.read()
        return Path(self._caminho("manifesto.json")).read_bytes()

    @staticmethod
    def _tag(bruto):
        return '"' + hashlib.sha256(bruto).hexdigest()[:16] + '"'

    def _carregar(self, bruto):
        manifesto = json.loads(bruto)
        con = duckdb.connect()
        con.sql("INSTALL spatial; LOAD spatial; SET GLOBAL geometry_always_xy = true")  # vale nos cursores
        if self.remoto:
            con.sql("INSTALL httpfs; LOAD httpfs")
        for t in TABELAS:
            arqs = [self._caminho(f"{uf}/{t}.parquet") for uf in manifesto["ufs"]]
            con.execute(f"CREATE TABLE {t} AS SELECT * FROM read_parquet({arqs!r}, union_by_name = true)")
        # cada par nos dois sentidos: a busca por um código vira igualdade simples (83 ms contra 453 ms no lote)
        con.execute("""CREATE TABLE sob_lado AS
            SELECT cod_imovel_a AS cod, cod_imovel_b AS outro, area_ha FROM sobreposicoes
            UNION ALL SELECT cod_imovel_b, cod_imovel_a, area_ha FROM sobreposicoes""")
        self.estado = (con, manifesto, self._tag(bruto))   # troca de uma vez só

    def atualizar(self):
        """Recarrega se o manifesto mudou. Devolve True se recarregou."""
        bruto = self._ler_manifesto()
        if self._tag(bruto) == self.etag:
            return False
        with self._trava:
            self._carregar(bruto)
        return True

    @property
    def manifesto(self):
        return self.estado[1]

    @property
    def etag(self):
        return self.estado[2]

    def cursor(self):
        return self.estado[0].cursor()

    def fotografias(self):
        return {uf: m["ultima"] for uf, m in self.manifesto["ufs"].items()}
