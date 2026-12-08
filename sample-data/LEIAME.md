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
