import { MapPinned } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import * as dados from '@/lib/dados'
import { frase } from '@/lib/historico'
import { dataBR, numeroBR } from '@/lib/status'

const CAMPOS: Record<string, string> = {
  status_imovel: 'Status', condicao: 'Condição', area: 'Área', geometria: 'Perímetro',
  entrada: 'Entrou', saida: 'Saiu', registros_repetidos: 'Repetidos',
}
// slots 1-7 da paleta categórica da skill dataviz (tokens --serie-N em index.css, claro e escuro)
const COR: Record<string, string> = {
  status_imovel: 'var(--serie-1)', condicao: 'var(--serie-2)', area: 'var(--serie-3)', geometria: 'var(--serie-4)',
  entrada: 'var(--serie-5)', saida: 'var(--serie-6)', registros_repetidos: 'var(--serie-7)',
}

type Props = {
  selecionar: (cod: string) => void
  mudaram: Awaited<ReturnType<typeof dados.mudaramUltima>>
  verNoMapa: () => void
}

export function LinhaDoTempo({ selecionar, mudaram, verNoMapa }: Props) {
  const [porData, setPorData] = useState<{ data: string; campos: Record<string, number>; total: number }[] | null>(null)
  const [ultimas, setUltimas] = useState<dados.Linha[]>([])

  useEffect(() => {
    dados.mudancasPorData().then((l) => {
      const m = new Map<string, Record<string, number>>()
      for (const x of l) m.set(x.data as string, { ...m.get(x.data as string), [x.campo as string]: x.n as number })
      setPorData([...m].map(([data, campos]) => ({ data, campos, total: Object.values(campos).reduce((a, b) => a + b, 0) })))
    })
    dados.ultimasMudancas().then(setUltimas)
  }, [])

  const fotos = [...new Set(Object.values(dados.manifesto.ufs).flatMap((u) => u.fotografias.map((f) => f.data)))].sort()
  if (porData === null) return <div aria-busy="true" className="h-40 animate-pulse bg-muted" />
  if (porData.length === 0) {
    return (
      <section className="max-w-2xl">
        <h2 className="mb-2 text-base font-semibold">O que mudou</h2>
        <p className="text-muted-foreground">
          {fotos.length === 1
            ? `Por enquanto só existe a coleta de ${dataBR(fotos[0])}.`
            : `As ${fotos.length} coletas (${fotos.map(dataBR).join(', ')}) não têm diferença entre si.`}{' '}
          O cadastro é baixado de novo toda segunda-feira, e as mudanças aparecem aqui a partir da próxima coleta.
        </p>
      </section>
    )
  }
  const maior = Math.max(...porData.map((d) => d.total))
  const presentes = Object.keys(CAMPOS).filter((c) => porData.some((d) => d.campos[c]))
  return (
    <section className="grid max-w-4xl gap-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold">O que mudou, por semana</h2>
        <p className="text-xs text-muted-foreground">
          Toda segunda-feira o cadastro é baixado de novo e comparado com a semana anterior. Cada barra soma o que mudou:
          imóveis que entraram ou saíram do Sicar e os que mudaram de situação, condição, área ou perímetro, e registros repetidos na fonte.
        </p>
        {mudaram && (
          <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={verNoMapa}>
            <MapPinned className="size-4" aria-hidden />
            Ver no mapa os {numeroBR(mudaram.codigos.length)} imóveis que mudaram em {dataBR(mudaram.para)}
          </Button>
        )}
      </div>
      <ul aria-label="Legenda" className="flex flex-wrap gap-3 text-xs">
        {presentes.map((c) => (
          <li key={c} className="flex items-center gap-1.5"><span aria-hidden className="size-2.5" style={{ background: COR[c] }} />{CAMPOS[c]}</li>
        ))}
      </ul>
      <ol className="grid gap-1.5">
        {porData.map((d) => (
          <li key={d.data} className="grid grid-cols-[6rem_1fr_4rem] items-center gap-2 text-xs">
            <span className="font-mono">{dataBR(d.data)}</span>
            <span className="flex h-4 gap-0.5" role="img"
                  aria-label={presentes.filter((c) => d.campos[c]).map((c) => `${CAMPOS[c]}: ${d.campos[c]}`).join('; ')}>
              {presentes.filter((c) => d.campos[c]).map((c) => (
                <span key={c} style={{ width: `${(100 * d.campos[c]) / maior}%`, background: COR[c] }} />
              ))}
            </span>
            <span className="text-right font-mono">{numeroBR(d.total)}</span>
          </li>
        ))}
      </ol>
      <h3 className="mt-2 font-semibold">Últimas mudanças</h3>
      <table className="text-xs">
        <thead className="text-left text-muted-foreground">
          <tr><th className="py-1 pr-3 font-medium">Data</th><th className="pr-3 font-medium">Imóvel</th>
              <th className="font-medium">O que mudou</th></tr>
        </thead>
        <tbody>
          {ultimas.map((m, i) => (
            <tr key={i} className="border-t">
              <td className="py-1 pr-3 font-mono">{dataBR(m.data_para as string)}</td>
              <td className="pr-3">
                <button type="button" onClick={() => selecionar(m.cod_imovel as string)}
                        className="whitespace-nowrap py-1 pointer-coarse:py-2.5 font-mono text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {m.cod_imovel as string}
                </button>
              </td>
              <td>{frase(m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
