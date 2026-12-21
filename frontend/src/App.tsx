import { useCallback, useEffect, useMemo, useState } from 'react'
import { Busca } from '@/components/Busca'
import { Dicionario } from '@/components/Dicionario'
import { Estatisticas } from '@/components/Estatisticas'
import { FichaImovel } from '@/components/FichaImovel'
import { LinhaDoTempo } from '@/components/LinhaDoTempo'
import { Mapa, type Foco } from '@/components/Mapa'
import { PainelFiltros } from '@/components/PainelFiltros'
import { Resultados } from '@/components/Resultados'
import { Verificacao } from '@/components/Verificacao'
import * as dados from '@/lib/dados'
import { temFiltro, type Filtros } from '@/lib/filtro'
import { escreverEstado, lerEstado } from '@/lib/url'
import { API, dataBR, diasDesde, numeroBR } from '@/lib/status'

type Vista = { nome: 'mapa'; cod?: string } | { nome: 'mudancas' } | { nome: 'dicionario' } | { nome: 'estatisticas' } | { nome: 'verificacao' }

const consulta = () => location.hash.split('?')[1] ?? ''

function lerHash(): Vista {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, '').split('?')[0])
  if (h === 'mudancas') return { nome: 'mudancas' }
  if (h === 'dicionario') return { nome: 'dicionario' }
  if (h === 'estatisticas') return { nome: 'estatisticas' }
  if (h === 'verificacao') return { nome: 'verificacao' }
  if (h.startsWith('imovel/')) return { nome: 'mapa', cod: h.slice(7) }
  return { nome: 'mapa' }
}
const irPara = (h: string) => { location.hash = h }

function useEscuro() {
  const [escuro, setEscuro] = useState(document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const o = new MutationObserver(() => setEscuro(document.documentElement.classList.contains('dark')))
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => o.disconnect()
  }, [])
  return escuro
}

export default function App() {
  const [erro, setErro] = useState<string | null>(null)
  const [pronto, setPronto] = useState(false)
  const [vista, setVista] = useState<Vista>(lerHash)
  const [filtros, setFiltros] = useState<Filtros>(() => lerEstado(consulta()).filtros)
  const [pagina, setPagina] = useState(1)
  const [resultado, setResultado] = useState<{ total: number | null; linhas: dados.Linha[] }>({ total: null, linhas: [] })
  const [codigos, setCodigos] = useState<string[] | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [opcoes, setOpcoes] = useState<{ municipios: { cod: number; municipio: string }[]; condicoes: string[] }>(
    { municipios: [], condicoes: [] })
  const [limites, setLimites] = useState<[number, number, number, number] | null>(null)
  const [ficha, setFicha] = useState<dados.Ficha | null>(null)
  const [geometria, setGeometria] = useState<GeoJSON.Geometry | null>(null)
  const [foco, setFoco] = useState<Foco | null>(null)
  const [mudaram, setMudaram] = useState<Awaited<ReturnType<typeof dados.mudaramUltima>>>(null)
  const [destacar, setDestacar] = useState(() => lerEstado(consulta()).destacar)
  const escuro = useEscuro()

  useEffect(() => {
    const ouvir = () => {
      setVista(lerHash())
      // link colado com filtros na mesma aba
      if (consulta()) { const e = lerEstado(consulta()); setFiltros(e.filtros); setPagina(1); setDestacar(e.destacar) }
    }
    addEventListener('hashchange', ouvir)
    return () => removeEventListener('hashchange', ouvir)
  }, [])

  useEffect(() => {
    // o mapa aparece com o manifesto; filtros, lista e ficha esperam o DuckDB, que baixa em paralelo
    dados.abrirMapa().then(setLimites).catch((e) => setErro(String(e)))
    dados.abrir()
      .then(async () => {
        const [municipios, condicoes] = await Promise.all([dados.municipios(), dados.condicoes()])
        setOpcoes({ municipios, condicoes })
        setMudaram(await dados.mudaramUltima())
        setPronto(true)
      })
      .catch((e) => setErro(String(e)))
  }, [])

  useEffect(() => {
    if (!pronto) return
    dados.listar(filtros, pagina).then(setResultado)
  }, [pronto, filtros, pagina])

  useEffect(() => {
    if (!pronto) return
    if (!temFiltro(filtros)) { setCodigos(null); setAviso(null); return }
    dados.codigos(filtros).then((c) => {
      setCodigos(c)
      setAviso(c === null ? 'Mais de 10.000 imóveis no resultado: o mapa mostra todos.' : null)
    })
  }, [pronto, filtros])

  const cod = vista.nome === 'mapa' ? vista.cod : undefined
  useEffect(() => {
    if (!pronto || !cod) { setFicha(null); setGeometria(null); return }
    let vivo = true
    dados.ficha(cod).then(async (f) => {
      if (!vivo) return
      setFicha(f)
      if (f) {
        const g = await dados.geometria(cod, f.reg.uf as string, f.reg.bbox as dados.Bbox)
        if (vivo) setGeometria(g)
      }
    })
    return () => { vivo = false }
  }, [pronto, cod])

  // a URL do mapa espelha filtros e destaque: o link pode ser compartilhado (sem novo item no histórico)
  useEffect(() => {
    if (vista.nome !== 'mapa') return
    const q = escreverEstado(filtros, destacar)
    const h = `#/${vista.cod ? `imovel/${encodeURIComponent(vista.cod)}` : ''}${q ? `?${q}` : ''}`
    if (location.hash !== h) history.replaceState(null, '', h)
  }, [vista, filtros, destacar])

  const selecionar = useCallback((c: string) => irPara(`/imovel/${encodeURIComponent(c)}`), [])
  const mudarFiltros = (f: Filtros) => { setFiltros(f); setPagina(1) }

  // escolher um município (no filtro, na busca ou nas estatísticas) leva o mapa até ele
  useEffect(() => {
    if (!pronto || filtros.municipio === undefined) return
    dados.caixaMunicipio(filtros.municipio).then((caixa) => setFoco((f) => ({ n: (f?.n ?? 0) + 1, caixa })))
  }, [pronto, filtros.municipio])
  const ufs = useMemo(() => (limites ? Object.entries(dados.manifesto.ufs) : []), [limites])
  const siglas = useMemo(() => ufs.map(([uf]) => uf), [ufs])
  const nomeUfs = siglas.map((uf) => uf.toUpperCase()).join(' e ')

  const link = (h: string, rotulo: string, ativo: boolean) => (
    <a href={`#/${h}`} aria-current={ativo ? 'page' : undefined}
       className="inline-flex min-h-9 items-center px-2 text-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:font-semibold aria-[current=page]:text-primary">
      {rotulo}
    </a>
  )

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr] bg-background font-sans text-sm text-foreground">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1.5">
        <h1 className="text-base font-semibold">CAR em arquivos abertos</h1>
        {ufs.map(([uf, m]) => (
          <p key={uf} className="text-xs text-muted-foreground">
            {uf.toUpperCase()}: fotografia de <span className="font-mono">{dataBR(m.ultima)}</span>,{' '}
            {numeroBR(m.imoveis)} imóveis
            {/* a coleta é semanal: passou de 8 dias, a última falhou */}
            {diasDesde(m.ultima) > 8 && <strong className="font-medium text-destructive"> (sem coleta nova há {diasDesde(m.ultima)} dias)</strong>}
          </p>
        ))}
        <nav aria-label="Seções" className="ml-auto flex flex-wrap items-center">
          {link('', 'Mapa', vista.nome === 'mapa')}
          {link('mudancas', 'O que mudou', vista.nome === 'mudancas')}
          {link('estatisticas', 'Estatísticas', vista.nome === 'estatisticas')}
          {link('verificacao', 'Verificação', vista.nome === 'verificacao')}
          {link('dicionario', 'Dicionário', vista.nome === 'dicionario')}
          <a href="dados.html" className="inline-flex min-h-9 items-center px-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Arquivos</a>
          <a href={`${API}/docs`} className="inline-flex min-h-9 items-center px-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">API</a>
        </nav>
      </header>

      {erro ? (
        <p role="alert" className="p-4 text-destructive">Não foi possível abrir os dados: {erro}</p>
      ) : vista.nome === 'mudancas' ? (
        <main className="overflow-y-auto p-4">
          {pronto && (
            <LinhaDoTempo selecionar={selecionar} mudaram={mudaram}
                          verNoMapa={() => { mudarFiltros({ mudouDesde: mudaram!.para }); setDestacar(true); irPara('/') }} />
          )}
        </main>
      ) : vista.nome === 'estatisticas' ? (
        <main className="overflow-y-auto p-4">
          {pronto && (
            <Estatisticas uf={nomeUfs} fotografias={ufs.map(([u, m]) => [u, m.ultima])} municipios={opcoes.municipios}
                          abrirNoMapa={(f) => { mudarFiltros(f); irPara('/') }} />
          )}
        </main>
      ) : vista.nome === 'verificacao' ? (
        <main className="overflow-y-auto p-4">{pronto && <Verificacao selecionar={selecionar} />}</main>
      ) : vista.nome === 'dicionario' ? (
        <main className="overflow-y-auto p-4"><Dicionario /></main>
      ) : (
        <main className="grid min-h-0 grid-rows-[auto_minmax(24rem,1fr)] lg:grid-cols-[26rem_1fr] lg:grid-rows-1">
          <aside className="grid grid-cols-1 content-start gap-4 overflow-y-auto border-b p-3 lg:border-r lg:border-b-0">
            <Busca selecionar={selecionar}
                   escolherMunicipio={(m) => mudarFiltros({ ...filtros, municipio: m })}
                   marcar={(lon, lat) => setFoco((f) => ({ n: (f?.n ?? 0) + 1, ponto: [lon, lat] }))} />
            <PainelFiltros valor={filtros} mudar={mudarFiltros} municipios={opcoes.municipios}
                           condicoes={opcoes.condicoes} temas={dados.temTemas()} />
            <Resultados filtros={filtros} total={resultado.total} linhas={resultado.linhas} pagina={pagina}
                        mudarPagina={setPagina} selecionado={cod} selecionar={selecionar} />
          </aside>
          <div className="relative min-h-0">
            {limites && (
              <Mapa ufs={siglas} limites={limites} codigos={codigos} geometria={geometria}
                    escuro={escuro} aoClicar={selecionar} foco={foco}
                    mudaram={mudaram} destacar={destacar} mudarDestacar={setDestacar} />
            )}
            {!pronto && <p role="status" className="absolute top-2 left-14 border bg-card px-2 py-1 text-xs">Carregando a base de consulta…</p>}
            {pronto && aviso && <p role="status" className="absolute top-2 left-14 border bg-card px-2 py-1 text-xs">{aviso}</p>}
            {cod && (
              <div className="absolute inset-x-2 bottom-10 grid max-h-[60%] grid-rows-[minmax(0,1fr)] sm:inset-x-auto sm:top-2 sm:right-2 sm:bottom-auto sm:max-h-[calc(100%-3rem)] sm:w-96">
                {ficha ? (
                  <FichaImovel ficha={ficha} fechar={() => irPara('/')} selecionar={selecionar}
                               primeiraFotografia={dados.manifesto.ufs[String(ficha.reg.uf).toLowerCase()]?.fotografias[0].data ?? ''} temas={dados.temTemas()} />
                ) : (
                  <p role="status" className="border bg-card p-3 text-xs">Carregando {cod}…</p>
                )}
              </div>
            )}
          </div>
        </main>
        )}
    </div>
  )
}
