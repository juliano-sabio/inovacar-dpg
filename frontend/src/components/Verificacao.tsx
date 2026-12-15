import { Download } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { consultar } from '@/lib/dados'
import { LIMITE, paraCSV, parseCodigos, verificar, type Verificado } from '@/lib/verificacao'
import { STATUS, dataBR, numeroBR } from '@/lib/status'

type Props = { selecionar: (cod: string) => void }

export function Verificacao({ selecionar }: Props) {
  const [texto, setTexto] = useState('')
  const [resultado, setResultado] = useState<Verificado[] | null>(null)
  const [trabalhando, setTrabalhando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const { codigos, excedeu } = parseCodigos(texto)

  async function conferir() {
    setErro(null)
    if (excedeu) { setResultado(null); return }
    setTrabalhando(true)
    try { setResultado(await verificar(consultar, codigos)) }
    catch (e) { setErro(String(e)) }
    finally { setTrabalhando(false) }
  }

  async function carregar(arquivo?: File) {
    if (arquivo) { setTexto(await arquivo.text()); setResultado(null) }
  }

  function baixar() {
    if (!resultado) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([paraCSV(resultado)], { type: 'text/csv' }))
    a.download = 'verificacao.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const achados = resultado?.filter((r) => r.encontrado).length ?? 0
  const comSob = resultado?.filter((r) => r.sobreposicoes > 0).length ?? 0

  return (
    <div className="mx-auto grid max-w-5xl gap-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold">Conferir vários imóveis de uma vez</h2>
        <p className="text-xs text-muted-foreground">
          Cole até {numeroBR(LIMITE)} códigos de imóvel (um por linha, ou separados por vírgula, ponto e vírgula ou
          espaço) ou carregue um arquivo de texto. A conferência roda no seu navegador.
        </p>
      </div>

      <div className="grid max-w-2xl gap-2">
        <Label htmlFor="v-codigos">Códigos dos imóveis</Label>
        <textarea id="v-codigos" value={texto} rows={6} spellCheck={false}
                  onChange={(e) => { setTexto(e.target.value); setResultado(null) }}
                  aria-invalid={excedeu} aria-describedby="v-contagem"
                  className="w-full border border-input bg-transparent px-2.5 py-1.5 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 aria-invalid:border-destructive" />
        <p id="v-contagem" className={excedeu ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {excedeu
            ? `${numeroBR(codigos.length)} códigos: o limite é ${numeroBR(LIMITE)} por verificação. Divida a lista e confira em partes.`
            : `${numeroBR(codigos.length)} ${codigos.length === 1 ? 'código' : 'códigos'}`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={codigos.length === 0 || excedeu || trabalhando} onClick={conferir}>
            {trabalhando ? 'Conferindo…' : 'Conferir'}
          </Button>
          <Label htmlFor="v-arquivo" className="sr-only">Carregar arquivo de códigos (.csv ou .txt)</Label>
          <input id="v-arquivo" type="file" accept=".csv,.txt"
                 onChange={(e) => { carregar(e.target.files?.[0]); e.target.value = '' }}
                 className="min-h-9 max-w-full text-xs file:mr-2 file:min-h-9 file:border file:border-input file:bg-background file:px-2.5 file:text-xs file:text-foreground hover:file:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </div>
        {erro && <p role="alert" className="text-xs text-destructive">Não foi possível conferir: {erro}</p>}
      </div>

      {resultado && (
        <section aria-labelledby="v-resumo" className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="v-resumo" className="text-sm font-semibold">
              {numeroBR(resultado.length)} {resultado.length === 1 ? 'verificado' : 'verificados'},{' '}
              {numeroBR(achados)} {achados === 1 ? 'encontrado' : 'encontrados'},{' '}
              {numeroBR(resultado.length - achados)} não {resultado.length - achados === 1 ? 'encontrado' : 'encontrados'},{' '}
              {numeroBR(comSob)} com sobreposição
            </h3>
            <Button type="button" variant="outline" size="sm" onClick={baixar} disabled={resultado.length === 0}>
              <Download className="size-4" aria-hidden />
              Exportar CSV
            </Button>
          </div>
          <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead>Código</TableHead><TableHead>Encontrado</TableHead><TableHead>Situação</TableHead>
              <TableHead>Condição</TableHead><TableHead className="text-right">Área (ha)</TableHead>
              <TableHead>Município</TableHead><TableHead className="text-right">Sobreposições</TableHead>
              <TableHead>Última mudança</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {resultado.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="py-1 font-mono">
                    {r.encontrado ? (
                      <button type="button" onClick={() => selecionar(r.cod_imovel)}
                              className="py-0 pointer-coarse:py-2.5 text-left text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                        {r.cod_imovel}
                      </button>
                    ) : r.cod_imovel}
                  </TableCell>
                  <TableCell className={r.encontrado ? 'py-1' : 'py-1 text-destructive'}>
                    {r.encontrado ? 'sim' : 'não'}
                  </TableCell>
                  <TableCell className="py-1">
                    {r.status_imovel && (
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-2.5 shrink-0"
                              style={{ background: `var(--status-${r.status_imovel.toLowerCase()})` }} />
                        {STATUS[r.status_imovel] ?? r.status_imovel}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="py-1">{r.condicao}</TableCell>
                  <TableCell className="py-1 text-right font-mono">{r.area === null ? '' : numeroBR(r.area, 2)}</TableCell>
                  <TableCell className="py-1">{r.municipio}</TableCell>
                  <TableCell className="py-1 text-right font-mono">{r.encontrado ? r.sobreposicoes : ''}</TableCell>
                  <TableCell className="py-1">
                    {r.ultima_mudanca && <><span className="font-mono">{dataBR(r.ultima_mudanca)}</span>: {r.campos}</>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  )
}
