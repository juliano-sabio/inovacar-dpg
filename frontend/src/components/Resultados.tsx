import { Download, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { POR_PAGINA, exportar, type Formato, type Linha } from '@/lib/dados'
import type { Filtros } from '@/lib/filtro'
import { STATUS, numeroBR } from '@/lib/status'

type Props = {
  filtros: Filtros
  total: number | null
  linhas: Linha[]
  pagina: number
  mudarPagina: (p: number) => void
  selecionado?: string
  selecionar: (cod: string) => void
}

export function Resultados({ filtros, total, linhas, pagina, mudarPagina, selecionado, selecionar }: Props) {
  const [exportando, setExportando] = useState<Formato | null>(null)
  const paginas = total ? Math.ceil(total / POR_PAGINA) : 1

  async function baixar(formato: Formato) {
    setExportando(formato)
    try {
      const blob = await exportar(filtros, formato)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `imoveis${filtros.municipio ? `_${filtros.municipio}` : ''}.${formato}`
      a.click()
      URL.revokeObjectURL(a.href)
    } finally {
      setExportando(null)
    }
  }

  if (total === null) {
    return (
      <div aria-busy="true" aria-label="Carregando imóveis" className="grid gap-1.5">
        {Array.from({ length: 12 }, (_, i) => <div key={i} className="h-6 animate-pulse bg-muted" />)}
      </div>
    )
  }

  return (
    <section aria-labelledby="resultados-titulo" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="resultados-titulo" className="text-sm font-semibold">
          {numeroBR(total)} {total === 1 ? 'imóvel' : 'imóveis'}
        </h2>
        <div className="flex gap-1" role="group" aria-label="Exportar o resultado">
          {(['csv', 'geojson', 'parquet'] as const).map((f) => (
            <Button key={f} variant="outline" size="sm" disabled={total === 0 || exportando !== null}
                    onClick={() => baixar(f)} aria-label={`Exportar ${numeroBR(total)} imóveis em ${f.toUpperCase()}`}>
              <Download className="size-4" aria-hidden />
              {exportando === f ? 'Gerando…' : f.toUpperCase()}
            </Button>
          ))}
        </div>
      </div>

      {total === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">Nenhum imóvel com esses filtros.</p>
      ) : (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead>Código</TableHead>
              <TableHead>Município</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Área (ha)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {linhas.map((l) => {
              const cod = l.cod_imovel as string
              const status = l.status_imovel as string
              return (
                <TableRow key={cod} data-state={cod === selecionado ? 'selected' : undefined}>
                  <TableCell className="max-w-32 py-1">
                    <button type="button" onClick={() => selecionar(cod)} title={cod}
                            className="block w-full truncate py-0 pointer-coarse:py-2.5 text-left font-mono text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                      {cod}
                    </button>
                  </TableCell>
                  <TableCell className="py-1">{l.municipio as string}</TableCell>
                  <TableCell className="py-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="size-2.5 shrink-0"
                            style={{ background: `var(--status-${status.toLowerCase()})` }} />
                      {STATUS[status] ?? status}
                    </span>
                  </TableCell>
                  <TableCell className="py-1 text-right font-mono">{numeroBR(l.area as number, 2)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}

      {paginas > 1 && (
        <nav aria-label="Páginas" className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {numeroBR((pagina - 1) * POR_PAGINA + 1)}–{numeroBR(Math.min(pagina * POR_PAGINA, total))} de {numeroBR(total)}
          </span>
          <span className="flex gap-1">
            <Button variant="outline" size="icon" className="size-9" disabled={pagina === 1}
                    onClick={() => mudarPagina(pagina - 1)} aria-label="Página anterior">
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <Button variant="outline" size="icon" className="size-9" disabled={pagina === paginas}
                    onClick={() => mudarPagina(pagina + 1)} aria-label="Próxima página">
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </span>
        </nav>
      )}
    </section>
  )
}
