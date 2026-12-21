import { useEffect, useState } from 'react'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { consultar, temTemas } from '@/lib/dados'
import { ambiental, estatisticas, porMunicipio, type Ambiental, type Estatisticas as Est, type LinhaMunicipio } from '@/lib/estatisticas'
import { SOBREPOSICOES, TEMAS, type Filtros } from '@/lib/filtro'
import { STATUS, dataBR, numeroBR } from '@/lib/status'

const TODOS = '__todos'
const pct = (a: number, b: number) => (b ? `${numeroBR((100 * a) / b, 1)}%` : '–')

type Props = {
  uf: string
  /** [uf, data da última fotografia] */
  fotografias: [string, string][]
  municipios: { cod: number; municipio: string }[]
  abrirNoMapa: (f: Filtros) => void
}

export function Estatisticas({ uf, fotografias, municipios, abrirNoMapa }: Props) {
  const [mun, setMun] = useState<number>()
  const [est, setEst] = useState<Est | null>(null)
  const [amb, setAmb] = useState<Ambiental | null>(null)
  const [linhas, setLinhas] = useState<LinhaMunicipio[]>([])
  const nome = municipios.find((m) => m.cod === mun)?.municipio

  useEffect(() => { porMunicipio(consultar).then(setLinhas) }, [])
  useEffect(() => {
    let vivo = true
    estatisticas(consultar, mun).then((e) => vivo && setEst(e))
    if (temTemas()) ambiental(consultar, mun).then((a) => vivo && setAmb(a))
    return () => { vivo = false }
  }, [mun])

  const th = 'text-right'
  const celula = 'py-1 text-right font-mono'
  const botaoLink = 'py-0 pointer-coarse:py-2.5 text-left text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold">Estatísticas de {nome ?? uf}</h2>
        <p className="text-xs text-muted-foreground">
          Retrato do cadastro em{' '}
          {fotografias.map(([u, d], i) => (
            <span key={u}>{i > 0 && ' e '}<span className="font-mono">{dataBR(d)}</span> ({u.toUpperCase()})</span>
          ))}. Clique num município ou numa
          área protegida para ver esses imóveis no mapa. Para sistemas, os mesmos números saem em{' '}
          <code className="font-mono">/estatisticas/&#123;município&#125;</code> da API.
        </p>
      </div>

      <div className="grid max-w-sm gap-1">
        <Label htmlFor="e-municipio">Município</Label>
        <Select value={mun?.toString() ?? TODOS} onValueChange={(v) => setMun(v === TODOS ? undefined : Number(v))}>
          <SelectTrigger id="e-municipio" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos os municípios</SelectItem>
            {municipios.map((m) => <SelectItem key={m.cod} value={String(m.cod)}>{m.municipio}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {!est ? (
        <div aria-busy="true" aria-label="Carregando estatísticas" className="grid gap-1.5">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-6 animate-pulse bg-muted" />)}
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {[
              ['Imóveis', numeroBR(est.imoveis)],
              ['Área declarada (ha)', numeroBR(est.areaHa, 2)],
              ['Sobrepostos a outro imóvel', numeroBR(est.comSobreposicao)],
              ['Perímetros com defeito, corrigidos', numeroBR(est.corrigidas)],
            ].map(([r, v]) => (
              <div key={r} className="grid gap-0.5">
                <dt className="text-xs text-muted-foreground">{r}</dt>
                <dd className="font-mono text-lg font-semibold">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-5 md:grid-cols-2">
            <section aria-labelledby="e-status" className="grid content-start gap-1">
              <h3 id="e-status" className="text-sm font-semibold">Por situação do cadastro</h3>
              <Table className="text-xs">
                <TableHeader><TableRow>
                  <TableHead>Situação</TableHead><TableHead className={th}>Imóveis</TableHead>
                  <TableHead className={th}>%</TableHead><TableHead className={th}>Área (ha)</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {est.porStatus.map((s) => (
                    <TableRow key={s.status}>
                      <TableCell className="py-1">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="size-2.5 shrink-0"
                                style={{ background: `var(--status-${s.status.toLowerCase()})` }} />
                          {STATUS[s.status] ?? s.status}
                        </span>
                      </TableCell>
                      <TableCell className={celula}>{numeroBR(s.imoveis)}</TableCell>
                      <TableCell className={celula}>{pct(s.imoveis, est.imoveis)}</TableCell>
                      <TableCell className={celula}>{numeroBR(s.area, 2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
            <section aria-labelledby="e-cond" className="grid content-start gap-1">
              <h3 id="e-cond" className="text-sm font-semibold">Por condição</h3>
              <Table className="text-xs">
                <TableHeader><TableRow>
                  <TableHead>Condição</TableHead><TableHead className={th}>Imóveis</TableHead>
                  <TableHead className={th}>%</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {est.porCondicao.map((c) => (
                    <TableRow key={c.condicao}>
                      <TableCell className="whitespace-normal py-1">{c.condicao}</TableCell>
                      <TableCell className={celula}>{numeroBR(c.imoveis)}</TableCell>
                      <TableCell className={celula}>{pct(c.imoveis, est.imoveis)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          </div>

          {amb && (
            <div className="grid gap-5 md:grid-cols-2">
              <section aria-labelledby="e-temas" className="grid content-start gap-1">
                <h3 id="e-temas" className="text-sm font-semibold">Declarado no CAR</h3>
                <Table className="text-xs">
                  <TableHeader><TableRow>
                    <TableHead>Tema</TableHead><TableHead className={th}>Imóveis</TableHead>
                    <TableHead className={th}>%</TableHead><TableHead className={th}>Área (ha)</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {amb.temas.map((t) => (
                      <TableRow key={t.tema}>
                        <TableCell className="py-1">{TEMAS[t.tema].nome}</TableCell>
                        <TableCell className={celula}>{numeroBR(t.imoveis)}</TableCell>
                        <TableCell className={celula}>{pct(t.imoveis, est.imoveis)}</TableCell>
                        <TableCell className={celula}>{numeroBR(t.area, 2)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </section>
              <section aria-labelledby="e-sobre" className="grid content-start gap-1">
                <h3 id="e-sobre" className="text-sm font-semibold">Imóveis sobre áreas protegidas, segundo o Sicar</h3>
                <Table className="text-xs">
                  <TableHeader><TableRow>
                    <TableHead>Área protegida</TableHead><TableHead className={th}>Imóveis</TableHead>
                    <TableHead className={th}>%</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {amb.sobre.map((s) => (
                      <TableRow key={s.sobreposicao}>
                        <TableCell className="py-1">
                          {s.imoveis === 0 ? SOBREPOSICOES[s.sobreposicao] : (
                            <button type="button" className={botaoLink}
                                    onClick={() => abrirNoMapa({ municipio: mun, sobreposicao: s.sobreposicao })}
                                    title={`Ver no mapa os imóveis sobre: ${SOBREPOSICOES[s.sobreposicao]}`}>
                              {SOBREPOSICOES[s.sobreposicao]}
                            </button>
                          )}
                        </TableCell>
                        <TableCell className={celula}>{numeroBR(s.imoveis)}</TableCell>
                        <TableCell className={celula}>{pct(s.imoveis, est.imoveis)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </section>
            </div>
          )}
        </>
      )}

      {mun === undefined && linhas.length > 0 && (
        <section aria-labelledby="e-mun" className="grid gap-1">
          <h3 id="e-mun" className="text-sm font-semibold">Por município</h3>
          <Table className="text-xs">
            <TableHeader><TableRow>
              <TableHead>Município</TableHead><TableHead className={th}>Imóveis</TableHead>
              <TableHead className={th}>Área (ha)</TableHead><TableHead className={th}>% ativos</TableHead>
              <TableHead className={th}>Sobrepostos a outro imóvel</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {linhas.map((m) => (
                <TableRow key={m.cod}>
                  <TableCell className="py-1">
                    <button type="button" onClick={() => abrirNoMapa({ municipio: m.cod })} title={`Ver ${m.municipio} no mapa`}
                            className={botaoLink}>
                      {m.municipio}
                    </button>
                  </TableCell>
                  <TableCell className={celula}>{numeroBR(m.imoveis)}</TableCell>
                  <TableCell className={celula}>{numeroBR(m.area, 2)}</TableCell>
                  <TableCell className={celula}>{pct(m.ativos, m.imoveis)}</TableCell>
                  <TableCell className={celula}>{numeroBR(m.comSobreposicao)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  )
}
