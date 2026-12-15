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
    "area_reserva_legal_ha": "Área de Reserva Legal declarada (proposta, averbada ou aprovada), em hectares, "
                             "calculada em EPSG:5880 a partir dos polígonos unidos. Nula se o imóvel não tem "
                             "o tema ou se a coleta temática não rodou.",
    "area_app_ha": "Área de Preservação Permanente declarada, em hectares, somando todos os tipos de APP (rio, "
                   "nascente, lago, vereda, topo de morro etc.) depois de unir os polígonos, para não contar "
                   "duas vezes onde eles se sobrepõem.",
    "area_vegetacao_nativa_ha": "Remanescente de vegetação nativa declarado, em hectares.",
    "area_consolidada_ha": "Área rural consolidada declarada (ocupação anterior a 22/07/2008), em hectares.",
    "situacao_analise": "Situação da análise do cadastro na consulta pública do Sicar.",
    "bioma": "Código do bioma informado pelo Sicar, como veio.",
    "modulos_rurais": "Tamanho do imóvel em módulos, como informado pela consulta pública.",
    "sobreposicao_area_indigena": "Sobreposição com terra indígena calculada pelo próprio Sicar, como veio. "
                                  "Zero quando não há. O Sicar não documenta a unidade; os valores são "
                                  "compatíveis com hectares (ex.: um PCT de 580.527 ha com 594.146 sobre unidade "
                                  "de conservação, ou seja, inteiro dentro dela). O mesmo vale para as outras "
                                  "colunas sobreposicao_*.",
    "sobreposicao_unidade_conservacao": "Sobreposição com unidade de conservação, calculada pelo Sicar.",
    "sobreposicao_quilombo": "Sobreposição com território quilombola, calculada pelo Sicar.",
    "sobreposicao_area_embargada": "Sobreposição com área embargada pelo Ibama, calculada pelo Sicar.",
    "sobreposicao_terras_da_uniao": "Sobreposição com terras da União, calculada pelo Sicar.",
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
    "temas.parquet": "Polígonos ambientais declarados, um por imóvel e tema (reserva_legal, app, "
                     "vegetacao_nativa, area_consolidada), já unidos. Colunas cod_imovel, tema, geometry.",
    "temas.pmtiles": "Tiles vetoriais de temas.parquet, uma camada por tema (cod_imovel).",
    "manifesto.json": "Fotografias usadas, contagens e sha256 de cada arquivo publicado.",
}

FONTE = {
    "wfs": "https://geoserver.car.gov.br/geoserver/sicar/wfs",
    "camada": "sicar:sicar_imoveis_<uf>",
    "frequencia": "semanal (segunda-feira), uma chamada por vez, com pausa entre chamadas",
    "wfs_tematico": "https://consulta.car.gov.br/geoserver/consulta_publica/wfs",
    "camadas_tematicas": "arl_*, app_*, vegetacao_nativa, area_consolidada (polígonos) e iru, ast, pct "
                         "(atributos, sem geometria), filtradas por uf",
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
