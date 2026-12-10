FROM debian:bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential git ca-certificates libsqlite3-dev zlib1g-dev \
 && git clone --depth 1 --branch 2.79.0 https://github.com/felt/tippecanoe.git /src \
 && make -C /src -j"$(nproc)" && make -C /src install

# tippecanoe + Python/DuckDB: gera o pacote inteiro (docker-compose) ou só os tiles (build.py --tiles)
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libsqlite3-0 zlib1g python3 python3-pip \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages "duckdb>=2.0,<2.1" \
 && python3 -c "import duckdb; duckdb.sql('INSTALL spatial')"
COPY --from=build /usr/local/bin/tippecanoe* /usr/local/bin/
