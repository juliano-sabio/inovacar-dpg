# Benchmark da API

`carga.py` mede, por cenário e número de usuários simultâneos: requisições por segundo, p50/p95/p99,
erros e o pico de CPU e RAM do container (via `docker stats`). Cada rodada dura 20 s e sorteia
códigos e municípios reais.

```
docker run -d --name car-bench -p 8001:8000 --cpus 0.1 --memory 512m --memory-swap 512m \
  -e CAR_DADOS=/publico -v "$PWD/publico:/publico:ro" simplica-car-api
python benchmarks/carga.py --api http://localhost:8001 --container car-bench --rotulo meu-perfil
```

O script se recusa a rodar contra a API pública: ela é a demonstração, não alvo de carga.

## Resultados de 11/12/2026

Roraima inteira: 30.380 imóveis, 54.038 pares de sobreposição, temas ambientais e cadastro.
Máquina local, Docker Desktop. Arquivos completos em `resultados/`.

**0,1 CPU e 512 MB, o tamanho do plano gratuito do Render:**

| Cenário | 1 usuário: p50 / p95 | 10 usuários: p95 | 50 usuários: p95 | req/s | Erros | RAM pico |
|---|---|---|---|---|---|---|
| Ficha do imóvel | 92 / 99 ms | 1,0 s | 4,2 s | 15–18 | 0 | 273 MB |
| Filtro por município (100 por página) | 99 / 126 ms | 1,4 s | 6,5 s | 10–11 | 0 | 316 MB |
| Estatísticas do município | 101 / 195 ms | 2,2 s | 11,6 s | 7–8 | 0 | 329 MB |
| Verificação de 100 códigos | 198 / 253 ms | 3,2 s | 15,1 s | 4,5–5,5 | 0 | 310 MB |

**1 CPU e 512 MB:**

| Cenário | 1 usuário: p50 / p95 | 10 usuários: p95 | 50 usuários: p95 | req/s | Erros | RAM pico |
|---|---|---|---|---|---|---|
| Ficha do imóvel | 6 / 7 ms | 101 ms | 505 ms | 124–163 | 0 | 288 MB |
| Filtro por município | 9 / 11 ms | 157 ms | 683 ms | 90–102 | 0 | 315 MB |
| Estatísticas do município | 12 / 15 ms | 286 ms | 1,4 s | 45–79 | 0 | 402 MB |
| Verificação de 100 códigos | 60 / 64 ms | 371 ms | 5,2 s | 16–39 | 16 de 462 com 50 usuários | 498 MB |

O que os números dizem:

- Nenhum erro com 0,1 CPU, mesmo com 50 usuários simultâneos: a API enfileira, não cai. A
  vazão é limitada pela CPU, que fica no teto em todas as rodadas.
- Com 1 CPU a vazão das consultas simples sobe cerca de 9 vezes. Escalar é trocar o plano ou subir mais réplicas: a
  API não tem estado, e cada réplica lê os mesmos arquivos.
- O caso mais pesado é a verificação em lote com 50 usuários e 1 CPU: a RAM chega a 498 MB dos 512 e
  3,5% das chamadas falham. Acima disso, mais memória ou mais réplicas.
- O mapa, a busca, os filtros e a exportação do portal não passam pela API: rodam no navegador
  sobre arquivos estáticos do GitHub Pages, servidos por CDN. A API é para quem integra por
  programa; a carga de quem só consulta não chega nela.

A verificação em lote agregava a base inteira de sobreposições a cada chamada. Filtrar pelos
códigos pedidos antes de agregar baixou o p50 com 1 usuário de 801 para 198 ms e os erros com 50
usuários de 50 para 0 (0,1 CPU; antes: `resultados/*_antes-otimizacao.json`).
