"""Teste de carga da API: p50/p95/p99, requisições por segundo e erros por cenário e concorrência,
com CPU e RAM do container (docker stats) durante cada rodada.

    docker compose up -d --build
    python benchmarks/carga.py --api http://localhost:8000 --container simplica-car-api-1

Para medir no tamanho do plano gratuito do Render (512 MB, 0,1 CPU), limite o container antes:
    docker update --cpus 0.1 --memory 512m --memory-swap 512m simplica-car-api-1

Não aponte para a API pública: ela é a demonstração, não alvo de carga.
"""
import argparse
import asyncio
import json
import random
import statistics
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx2 as httpx


def amostra(api):
    """Códigos e municípios reais para sortear, lidos da própria API."""
    r = httpx.get(f"{api}/imoveis", params={"limite": 1000}, timeout=120).json()
    cods = [i["cod_imovel"] for i in r["imoveis"]]
    muns = sorted({i["cod_municipio_ibge"] for i in r["imoveis"]})
    return cods, muns, r["fotografia"]


def cenarios(cods, muns):
    return {
        "ficha": lambda: ("GET", f"/imoveis/{random.choice(cods)}", None),
        "filtro_municipio": lambda: ("GET", f"/imoveis?municipio={random.choice(muns)}&limite=100", None),
        "estatisticas": lambda: ("GET", f"/estatisticas/{random.choice(muns)}", None),
        "verificacao_100": lambda: ("POST", "/verificacao", {"codigos": random.sample(cods, min(100, len(cods)))}),
    }


class Recursos:
    """Pico de CPU e RAM do container enquanto a rodada corre (docker stats leva ~1 s por leitura)."""

    def __init__(self, container):
        self.container, self.cpu, self.ram_mb, self._parar = container, 0.0, 0.0, threading.Event()

    def __enter__(self):
        if self.container:
            self._t = threading.Thread(target=self._ler, daemon=True)
            self._t.start()
        return self

    def _ler(self):
        while not self._parar.is_set():
            r = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}};{{.MemUsage}}",
                                self.container], capture_output=True, text=True)
            if r.returncode == 0 and ";" in r.stdout:
                cpu, mem = r.stdout.strip().split(";")
                self.cpu = max(self.cpu, float(cpu.rstrip("%")))
                self.ram_mb = max(self.ram_mb, mb(mem.split("/")[0].strip()))

    def __exit__(self, *_):
        self._parar.set()
        if self.container:
            self._t.join()


def mb(texto):
    for unidade, fator in (("GiB", 1024), ("MiB", 1), ("KiB", 1 / 1024), ("B", 1 / 1024 ** 2)):
        if texto.endswith(unidade):
            return float(texto[: -len(unidade)]) * fator
    return 0.0


async def rodada(api, pedido, concorrencia, duracao):
    tempos, erros = [], 0
    fim = time.monotonic() + duracao
    limites = httpx.Limits(max_connections=concorrencia, max_keepalive_connections=concorrencia)
    async with httpx.AsyncClient(base_url=api, timeout=60, limits=limites) as cliente:
        async def trabalhador():
            nonlocal erros
            while time.monotonic() < fim:
                metodo, caminho, corpo = pedido()
                t0 = time.perf_counter()
                try:
                    r = await cliente.request(metodo, caminho, json=corpo)
                    ok = r.status_code == 200
                except httpx.HTTPError:
                    ok = False
                tempos.append(time.perf_counter() - t0)
                erros += not ok
        await asyncio.gather(*(trabalhador() for _ in range(concorrencia)))
    return tempos, erros


def percentil(xs, p):
    return statistics.quantiles(xs, n=100, method="inclusive")[p - 1] if len(xs) > 1 else xs[0]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--api", default="http://localhost:8000")
    p.add_argument("--container", help="nome do container da API, para CPU/RAM via docker stats")
    p.add_argument("--concorrencias", default="1,10,50", help="usuários simultâneos, separados por vírgula")
    p.add_argument("--duracao", type=float, default=20, help="segundos por rodada")
    p.add_argument("--cenarios", help="só estes, separados por vírgula (padrão: todos)")
    p.add_argument("--rotulo", default="local", help="nome do perfil medido (ex.: render-free-512mb)")
    a = p.parse_args()
    if "onrender.com" in a.api:
        raise SystemExit("a API pública é a demonstração; rode a carga no docker compose")

    cods, muns, fotografia = amostra(a.api)
    resultados = []
    print(f"| cenário | simultâneos | req/s | p50 ms | p95 ms | p99 ms | erros | CPU pico | RAM pico |")
    print(f"|---|---|---|---|---|---|---|---|---|")
    for nome, pedido in cenarios(cods, muns).items():
        if a.cenarios and nome not in a.cenarios.split(","):
            continue
        for c in map(int, a.concorrencias.split(",")):
            with Recursos(a.container) as rec:
                tempos, erros = asyncio.run(rodada(a.api, pedido, c, a.duracao))
            r = {"cenario": nome, "simultaneos": c, "requisicoes": len(tempos), "req_s": len(tempos) / a.duracao,
                 "p50_ms": percentil(tempos, 50) * 1e3, "p95_ms": percentil(tempos, 95) * 1e3,
                 "p99_ms": percentil(tempos, 99) * 1e3, "erros": erros,
                 "cpu_pico_pct": rec.cpu if a.container else None, "ram_pico_mb": rec.ram_mb if a.container else None}
            resultados.append(r)
            print(f"| {nome} | {c} | {r['req_s']:.1f} | {r['p50_ms']:.0f} | {r['p95_ms']:.0f} | {r['p99_ms']:.0f} "
                  f"| {erros} | {rec.cpu:.0f}% | {rec.ram_mb:.0f} MB |", flush=True)

    destino = Path(__file__).parent / "resultados" / f"{datetime.now(timezone.utc):%Y-%m-%d}_{a.rotulo}.json"
    destino.parent.mkdir(exist_ok=True)
    destino.write_text(json.dumps({"api": a.api, "rotulo": a.rotulo, "fotografia": fotografia,
                                   "duracao_s": a.duracao, "medido_em": datetime.now(timezone.utc).isoformat(),
                                   "resultados": resultados}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n-> {destino}")


if __name__ == "__main__":
    main()
