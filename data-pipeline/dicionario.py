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
