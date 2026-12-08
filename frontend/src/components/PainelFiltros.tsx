import { Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { temFiltro, type Filtros } from '@/lib/filtro'
import { STATUS } from '@/lib/status'

const TODOS = '__todos' // o Select do Radix não aceita valor vazio

type Props = {
  valor: Filtros
  mudar: (f: Filtros) => void
  municipios: { cod: number; municipio: string }[]
  condicoes: string[]
  buscarCodigo: (cod: string) => Promise<boolean>
}

export function PainelFiltros({ valor, mudar, municipios, condicoes, buscarCodigo }: Props) {
  const [codigo, setCodigo] = useState('')
  const [naoAchou, setNaoAchou] = useState(false)
  const numero = (s: string) => (s === '' ? undefined : Number(s.replace(',', '.')))
  const escolha = (s: string) => (s === TODOS ? undefined : s)

  return (
    <div className="grid gap-3">
      <form className="grid gap-1" role="search"
            onSubmit={async (e) => { e.preventDefault(); setNaoAchou(!(await buscarCodigo(codigo.trim()))) }}>
        <Label htmlFor="busca-codigo">Código do imóvel</Label>
        <div className="flex gap-1">
          <Input id="busca-codigo" value={codigo} onChange={(e) => { setCodigo(e.target.value); setNaoAchou(false) }}
                 placeholder="RR-1400100-…" className="font-mono" spellCheck={false}
                 aria-invalid={naoAchou} aria-describedby={naoAchou ? 'busca-erro' : undefined} />
          <Button type="submit" size="icon" className="size-9 shrink-0" disabled={codigo.trim() === ''}
                  aria-label="Buscar código">
            <Search className="size-4" aria-hidden />
          </Button>
        </div>
        {naoAchou && <p id="busca-erro" className="text-xs text-destructive">Código não está na última fotografia.</p>}
      </form>

      <fieldset className="grid grid-cols-2 gap-x-2 gap-y-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Filtros</legend>

        <div className="col-span-2 grid gap-1">
          <Label htmlFor="f-municipio">Município</Label>
          <Select value={valor.municipio?.toString() ?? TODOS}
                  onValueChange={(v) => mudar({ ...valor, municipio: v === TODOS ? undefined : Number(v) })}>
            <SelectTrigger id="f-municipio" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {municipios.map((m) => <SelectItem key={m.cod} value={String(m.cod)}>{m.municipio}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1">
          <Label htmlFor="f-status">Status</Label>
          <Select value={valor.status ?? TODOS} onValueChange={(v) => mudar({ ...valor, status: escolha(v) })}>
            <SelectTrigger id="f-status" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {Object.entries(STATUS).map(([s, nome]) => <SelectItem key={s} value={s}>{nome}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1">
          <Label htmlFor="f-mudou">Mudou desde</Label>
          <Input id="f-mudou" type="date" value={valor.mudouDesde ?? ''}
                 onChange={(e) => mudar({ ...valor, mudouDesde: e.target.value || undefined })} />
        </div>

        <div className="col-span-2 grid gap-1">
          <Label htmlFor="f-condicao">Condição</Label>
          <Select value={valor.condicao ?? TODOS} onValueChange={(v) => mudar({ ...valor, condicao: escolha(v) })}>
            <SelectTrigger id="f-condicao" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todas</SelectItem>
              {condicoes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-1">
          <Label htmlFor="f-area-min">Área mínima (ha)</Label>
          <Input id="f-area-min" inputMode="decimal" className="font-mono" value={valor.areaMin ?? ''}
                 onChange={(e) => mudar({ ...valor, areaMin: numero(e.target.value) })} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="f-area-max">Área máxima (ha)</Label>
          <Input id="f-area-max" inputMode="decimal" className="font-mono" value={valor.areaMax ?? ''}
                 onChange={(e) => mudar({ ...valor, areaMax: numero(e.target.value) })} />
        </div>

        <Button type="button" variant="ghost" size="sm" className="col-span-2 justify-self-start"
                disabled={!temFiltro(valor)} onClick={() => mudar({})}>
          Limpar filtros
        </Button>
      </fieldset>
    </div>
  )
}
