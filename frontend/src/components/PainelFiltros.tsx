import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SOBREPOSICOES, TEMAS, temFiltro, type Filtros, type Sobreposicao, type Tema } from '@/lib/filtro'
import { STATUS } from '@/lib/status'

const TODOS = '__todos' // o Select do Radix não aceita valor vazio

type Props = {
  valor: Filtros
  mudar: (f: Filtros) => void
  municipios: { cod: number; municipio: string }[]
  condicoes: string[]
  /** o pacote tem a coleta temática: mostra os filtros de tema e de sobreposição do Sicar */
  temas: boolean
}

export function PainelFiltros({ valor, mudar, municipios, condicoes, temas }: Props) {
  const numero = (s: string) => (s === '' ? undefined : Number(s.replace(',', '.')))
  const escolha = (s: string) => (s === TODOS ? undefined : s)
  // filtro avançado em uso (vindo das estatísticas, p. ex.) fica à vista
  const avancado = Boolean(valor.condicao || valor.mudouDesde || valor.areaMin !== undefined ||
    valor.areaMax !== undefined || valor.tema || valor.sobreposicao)

  return (
    <div className="grid gap-3">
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

        <div className="col-span-2 grid gap-1">
          <Label htmlFor="f-status">Situação do cadastro</Label>
          <Select value={valor.status ?? TODOS} onValueChange={(v) => mudar({ ...valor, status: escolha(v) })}>
            <SelectTrigger id="f-status" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {Object.entries(STATUS).map(([s, nome]) => <SelectItem key={s} value={s}>{nome}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <details className="group col-span-2" open={avancado || undefined}>
          <summary className="flex min-h-9 cursor-pointer items-center text-sm text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Mais filtros: área, data de mudança, condição, temas ambientais
          </summary>
          <div className="grid grid-cols-2 gap-x-2 gap-y-2 pt-1">
            <div className="col-span-2 grid gap-1">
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

            {temas && (
              <>
                <div className="grid gap-1">
                  <Label htmlFor="f-tema">Declarou</Label>
                  <Select value={valor.tema ?? TODOS} onValueChange={(v) => mudar({ ...valor, tema: escolha(v) as Tema | undefined })}>
                    <SelectTrigger id="f-tema" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={TODOS}>Qualquer</SelectItem>
                      {Object.entries(TEMAS).map(([t, { nome }]) => <SelectItem key={t} value={t}>{nome}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="f-sobre">Sobre (segundo o Sicar)</Label>
                  <Select value={valor.sobreposicao ?? TODOS}
                          onValueChange={(v) => mudar({ ...valor, sobreposicao: escolha(v) as Sobreposicao | undefined })}>
                    <SelectTrigger id="f-sobre" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={TODOS}>Qualquer</SelectItem>
                      {Object.entries(SOBREPOSICOES).map(([s, nome]) => <SelectItem key={s} value={s}>{nome}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>
        </details>

        <Button type="button" variant="ghost" size="sm" className="col-span-2 justify-self-start"
                disabled={!temFiltro(valor)} onClick={() => mudar({})}>
          Limpar filtros
        </Button>
      </fieldset>
    </div>
  )
}
