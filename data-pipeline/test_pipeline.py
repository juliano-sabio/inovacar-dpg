import duckdb

import build
import mock_sicar


def test_mock_para_geoparquet(tmp_path):
    imoveis, temas = mock_sicar.gerar(por_municipio=40, seed=1)
    mock_sicar.escrever(tmp_path / "raw" / "RR", imoveis, temas)
    build.build(tmp_path / "raw", tmp_path / "data")

    con = duckdb.connect()
    con.sql("LOAD spatial")
    imv = f"read_parquet('{(tmp_path / 'data/imoveis/**/*.parquet').as_posix()}', hive_partitioning=true)"

    assert con.execute(f"SELECT count(*) FROM {imv}").fetchone()[0] == len(imoveis)
    assert con.execute(f"SELECT count(DISTINCT cod_municipio) FROM {imv}").fetchone()[0] == len(mock_sicar.MUNICIPIOS)
    # partição bate com o código do imóvel
    assert con.execute(f"SELECT count(*) FROM {imv} WHERE split_part(cod_imovel,'-',2) <> cod_municipio::VARCHAR").fetchone()[0] == 0
    # geometria sobrevive como GEOMETRY (GeoParquet), não como blob
    assert con.execute(f"SELECT typeof(geometry) FROM {imv} LIMIT 1").fetchone()[0] == "GEOMETRY('EPSG:4674')"
    # temas cabem dentro do imóvel
    assert con.execute(f"SELECT count(*) FROM {imv} WHERE app_ha + area_consolidada_ha + vegetacao_nativa_ha > area_ha * 1.001").fetchone()[0] == 0
    # o mock força ~5% de sobreposição; a detecção é simétrica
    pares = con.execute(f"SELECT cod_imovel, unnest(sobreposicoes) AS outro FROM {imv}").fetchall()
    assert set(pares) == {(b, a) for a, b in pares}
    assert len({a for a, _ in pares}) >= 2 * (len(imoveis) // 20)  # cada caso forçado gera um par
    assert con.execute(f"SELECT count(DISTINCT status) FROM {imv}").fetchone()[0] >= 3
