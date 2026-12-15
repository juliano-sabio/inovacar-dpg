import { ExternalLink, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Ficha } from '@/lib/dados'
import { SOBREPOSICOES, TEMAS } from '@/lib/filtro'
import { API, STATUS, dataBR, numeroBR } from '@/lib/status'

type Props = {
  ficha: Ficha; fechar: () => void; selecionar: (cod: string) => void; primeiraFotografia: string
  /** o pacote tem a coleta temática */
  temas: boolean
}

const NOMES_CAMPO: Record<string, string> = {
  entrada: 'Entrou na base', saida: 'Saiu da base', status_imovel: 'Status', condicao: 'Condição',
  area: 'Área declarada', geometria: 'Perímetro', registros_repetidos: 'Registros repetidos',
}

// o que cada situação quer dizer, para quem não conhece o CAR
const SITUACAO: Record<string, string> = {
  AT: 'a inscrição está válida.',
  PE: 'o órgão ambiental pediu correções que ainda não foram feitas.',
  SU: 'a inscrição foi suspensa pelo órgão ambiental ou por decisão judicial.',
  CA: 'a inscrição foi cancelada e não vale mais.',
}

const artigo = (nome: string) => (nome === 'Terras da União' ? 'terras da União' : nome.toLowerCase())

export function FichaImovel({ ficha, fechar, selecionar, primeiraFotografia, temas }: Props) {
  const r = ficha.reg
  const cod = r.cod_imovel as string
  const linhas: [string, string][] = [
    ['Status', STATUS[r.status_imovel as string] ?? (r.status_imovel as string)],
    ['Condição', (r.condicao as string) ?? 'não informada'],
    ['Área declarada', `${numeroBR(r.area as number, 2)} ha`],
    ['Módulos fiscais', numeroBR(r.m_fiscal as number, 2)],
    ['Tipo', r.tipo_imovel as string],
    ['Município', `${r.municipio} (${r.cod_municipio_ibge})`],
    ['Inscrição', dataBR(new Date(r.dat_criacao as number).toISOString())],
    ...(r.situacao_analise ? [['Análise', r.situacao_analise as string] as [string, string]] : []),
  ]
  const area = r.area as number
  const frase = (nome: string, v: number | null) => v == null || v <= 0
    ? `Não declarou ${nome}.` : `Declarou ${numeroBR((100 * v) / area, 0)}% da área como ${nome}.`
  const sobreSicar = Object.entries(SOBREPOSICOES)
    .map(([k, nome]) => [nome, r[`sobreposicao_${k}`] as number | null] as const)
    .filter(([, v]) => v != null && v > 0)
  return (
    <section aria-labelledby="ficha-titulo" className="grid max-h-full grid-cols-1 gap-3 overflow-y-auto border bg-card p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <hgroup className="grid gap-0.5">
          <h2 id="ficha-titulo" className="text-sm font-semibold">Imóvel em {r.municipio as string}</h2>
          <p className="break-all font-mono text-muted-foreground">{cod}</p>
        </hgroup>
        <Button variant="ghost" size="icon" className="size-9 shrink-0" onClick={fechar} aria-label="Fechar ficha">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      <ul aria-label="Resumo" className="grid gap-1.5 text-sm">
        <li className="flex gap-2">
          <span aria-hidden className="mt-1.5 size-2.5 shrink-0" style={{ background: `var(--status-${(r.status_imovel as string).toLowerCase()})` }} />
          <span><strong>Cadastro {(STATUS[r.status_imovel as string] ?? (r.status_imovel as string)).toLowerCase()}</strong>: {SITUACAO[r.status_imovel as string] ?? ''}</span>
        </li>
        <li>Área declarada de <span className="font-mono">{numeroBR(area, area < 10 ? 2 : 0)} ha</span>, inscrita em {dataBR(new Date(r.dat_criacao as number).toISOString())}.</li>
        {temas && <li>{frase('Reserva Legal', r.area_reserva_legal_ha as number | null)} {frase('vegetação nativa', r.area_vegetacao_nativa_ha as number | null)}</li>}
        {sobreSicar.map(([nome, v]) => (
          <li key={nome} className="text-destructive">O Sicar aponta sobreposição com {artigo(nome)} (<span className="font-mono">{numeroBR(v!, 2)} ha</span>).</li>
        ))}
      </ul>

      <details className="grid gap-3">
        <summary className="flex min-h-9 cursor-pointer items-center text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Ver detalhes técnicos
        </summary>
        <div className="grid gap-3 pt-1">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {linhas.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className={k === 'Área declarada' || k === 'Módulos fiscais' || k === 'Inscrição' ? 'font-mono' : ''}>{v}</dd>
            </div>
          ))}
        </dl>
        {r.geometria_corrigida === true && (
          <p className="text-muted-foreground">A geometria publicada pelo Sicar era inválida e foi corrigida.</p>
        )}

        {temas && (
          <div className="grid gap-1">
            <h3 className="font-semibold">Declarado no CAR</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {Object.values(TEMAS).map(({ nome, coluna }) => {
                const v = r[coluna] as number | null
                return (
                  <div key={coluna} className="contents">
                    <dt className="text-muted-foreground">{nome}</dt>
                    <dd className={v == null ? 'text-muted-foreground' : 'font-mono'}>
                      {v == null ? 'não declarada' : `${numeroBR(v, 2)} ha (${numeroBR((100 * v) / area, 1)}%)`}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </div>
        )}

        {temas && (
          <div className="grid gap-1">
            <h3 className="font-semibold">Sobreposições apontadas pelo Sicar</h3>
            {sobreSicar.length === 0 ? <p className="text-muted-foreground">Nenhuma com terra indígena, unidade de conservação, quilombo, área embargada ou terras da União.</p> : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                {sobreSicar.map(([nome, v]) => (
                  <div key={nome} className="contents">
                    <dt>{nome}</dt>
                    <dd className="font-mono">{numeroBR(v!, 2)} ha</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        )}
        <a href={`${API}/imoveis/${encodeURIComponent(cod)}`} target="_blank" rel="noreferrer"
           className="inline-flex items-center gap-1 pointer-coarse:min-h-9 text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Mesmo imóvel na API <ExternalLink className="size-4" aria-hidden />
        </a>
        </div>
      </details>

      <div className="grid gap-1">
        <h3 className="font-semibold">Sobreposições com outros imóveis ({ficha.sobreposicoes.length})</h3>
        {ficha.sobreposicoes.length === 0 ? <p className="text-muted-foreground">Nenhuma com área em comum.</p> : (
          <ul className="grid grid-cols-1 gap-0.5">
            {ficha.sobreposicoes.map((s) => (
              <li key={s.cod_imovel as string} className="flex justify-between gap-2">
                <button type="button" onClick={() => selecionar(s.cod_imovel as string)}
                        className="truncate py-1 pointer-coarse:py-2.5 font-mono text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {s.cod_imovel as string}
                </button>
                <span className="shrink-0 font-mono">{numeroBR(s.area_ha as number, 2)} ha</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-1">
        <h3 className="font-semibold">Histórico</h3>
        {ficha.mudancas.length === 0 ? (
          <p className="text-muted-foreground">Sem mudanças desde a primeira fotografia ({dataBR(primeiraFotografia)}).</p>
        ) : (
          <ol className="grid gap-1">
            {ficha.mudancas.map((m, i) => (
              <li key={i}>
                <span className="font-mono">{dataBR(m.data_para as string)}</span>{' '}
                {NOMES_CAMPO[m.campo as string] ?? (m.campo as string)}
                {m.valor_de != null && <>: <s className="text-muted-foreground">{m.valor_de as string}</s> → {m.valor_para as string}</>}
              </li>
            ))}
          </ol>
        )}
      </div>

    </section>
  )
}
