import { ExternalLink, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Ficha } from '@/lib/dados'
import { API, STATUS, dataBR, numeroBR } from '@/lib/status'

type Props = { ficha: Ficha; fechar: () => void; selecionar: (cod: string) => void; primeiraFotografia: string }

const NOMES_CAMPO: Record<string, string> = {
  entrada: 'Entrou na base', saida: 'Saiu da base', status_imovel: 'Status', condicao: 'Condição',
  area: 'Área declarada', geometria: 'Perímetro', registros_repetidos: 'Registros repetidos',
}

export function FichaImovel({ ficha, fechar, selecionar, primeiraFotografia }: Props) {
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
  ]
  return (
    <section aria-labelledby="ficha-titulo" className="grid max-h-full grid-cols-1 gap-3 overflow-y-auto border bg-card p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <h2 id="ficha-titulo" className="break-all font-mono text-sm font-medium">{cod}</h2>
        <Button variant="ghost" size="icon" className="size-9 shrink-0" onClick={fechar} aria-label="Fechar ficha">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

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

      <div className="grid gap-1">
        <h3 className="font-semibold">Sobreposições ({ficha.sobreposicoes.length})</h3>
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

      <a href={`${API}/imoveis/${encodeURIComponent(cod)}`} target="_blank" rel="noreferrer"
         className="inline-flex items-center gap-1 pointer-coarse:min-h-9 text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Mesmo imóvel na API <ExternalLink className="size-4" aria-hidden />
      </a>
    </section>
  )
}
