import { useEffect, useState } from 'react'
import { url } from '@/lib/dados'
import { numeroBR } from '@/lib/status'

type Dic = {
  fonte: Record<string, string>
  campos: Record<string, string>
  arquivos: Record<string, string>
  download_publico: { nomes: Record<string, string>; diferencas: string[] }
  por_uf: Record<string, { condicao: Record<string, number>; divergencias: { chave: string; imoveis: number; descricao: string }[] }>
}

export function Dicionario() {
  const [dic, setDic] = useState<Dic | null>(null)
  useEffect(() => { fetch(url('dicionario.json')).then((r) => r.json()).then(setDic) }, [])
  if (!dic) return <div aria-busy="true" className="h-64 animate-pulse bg-muted" />
  const th = 'py-1 pr-4 text-left font-medium text-muted-foreground'
  return (
    <article className="grid max-w-4xl gap-6 text-sm">
      <header>
        <h2 className="text-base font-semibold">Dicionário de dados</h2>
        <p className="text-muted-foreground">
          Fonte: <a className="text-primary underline underline-offset-2" href={dic.fonte.wfs}>WFS público do Sicar</a>, camada{' '}
          <code className="font-mono">{dic.fonte.camada}</code>, coleta {dic.fonte.frequencia}.{' '}
          Versão legível por máquina: <a className="text-primary underline underline-offset-2" href="dicionario.json">dicionario.json</a>.
        </p>
      </header>

      <section>
        <h3 className="mb-1 font-semibold">Campos de imoveis.parquet</h3>
        <table className="w-full text-xs"><tbody>
          {Object.entries(dic.campos).map(([c, d]) => (
            <tr key={c} className="border-t align-top"><td className="py-1 pr-4 font-mono">{c}</td><td className="py-1">{d}</td></tr>
          ))}
        </tbody></table>
      </section>

      <section>
        <h3 className="mb-1 font-semibold">Arquivos</h3>
        <table className="w-full text-xs"><tbody>
          {Object.entries(dic.arquivos).map(([a, d]) => (
            <tr key={a} className="border-t align-top"><td className="py-1 pr-4 font-mono">{a}</td><td className="py-1">{d}</td></tr>
          ))}
        </tbody></table>
      </section>

      {Object.entries(dic.por_uf).map(([uf, v]) => (
        <section key={uf} className="grid gap-3">
          <h3 className="font-semibold">{uf.toUpperCase()}: valores encontrados de condicao</h3>
          <table className="text-xs">
            <thead><tr><th className={th}>condicao</th><th className={`${th} text-right`}>imóveis</th></tr></thead>
            <tbody>
              {Object.entries(v.condicao).map(([c, n]) => (
                <tr key={c} className="border-t"><td className="py-1 pr-4">{c}</td><td className="py-1 text-right font-mono">{numeroBR(n)}</td></tr>
              ))}
            </tbody>
          </table>
          <h3 className="font-semibold">{uf.toUpperCase()}: divergências na fonte, mantidas como vieram</h3>
          <ul className="grid gap-1 text-xs">
            {v.divergencias.map((d) => <li key={d.chave}><span className="font-mono">{numeroBR(d.imoveis)}</span> imóveis: {d.descricao}</li>)}
          </ul>
        </section>
      ))}

      <section>
        <h3 className="mb-1 font-semibold">Equivalência com o download público (zip)</h3>
        <table className="text-xs">
          <thead><tr><th className={th}>neste pacote</th><th className={th}>no zip</th></tr></thead>
          <tbody>
            {Object.entries(dic.download_publico.nomes).map(([a, b]) => (
              <tr key={a} className="border-t"><td className="py-1 pr-4 font-mono">{a}</td><td className="py-1 font-mono">{b}</td></tr>
            ))}
          </tbody>
        </table>
        <ul className="mt-2 list-disc pl-5 text-xs">{dic.download_publico.diferencas.map((d) => <li key={d}>{d}</li>)}</ul>
      </section>
    </article>
  )
}
