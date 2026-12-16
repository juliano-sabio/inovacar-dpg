import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { FilterSpecification, GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Protocol } from 'pmtiles'
import { manifesto, urlVersao } from '@/lib/dados'
import { TEMAS, type Tema } from '@/lib/filtro'
import { CORES_STATUS, CORES_TEMA, STATUS, dataBR, numeroBR } from '@/lib/status'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

// no build o MapLibre não acha o próprio worker (calcula o caminho a partir do módulo, que o bundler move)
maplibregl.setWorkerUrl(workerUrl)
maplibregl.addProtocol('pmtiles', new Protocol().tile)

const ESTILO = {
  claro: 'https://tiles.openfreemap.org/styles/positron',
  escuro: 'https://tiles.openfreemap.org/styles/dark',
}
const VAZIO: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
// imagem de satélite sem chave de acesso; os termos da Esri pedem a atribuição abaixo
const SATELITE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
// contorno dos imóveis que mudaram na última coleta: fora das cores de status e de tema, ≥ 4,5:1 no fundo de cada estilo
const COR_MUDOU = { claro: '#0e7490', escuro: '#22d3ee' }

/** Para onde levar o mapa: a caixa de um município ou um ponto procurado. `n` muda a cada pedido. */
export type Foco = { n: number; caixa?: [number, number, number, number]; ponto?: [number, number] }

type Props = {
  uf: string
  limites: [number, number, number, number]
  codigos: string[] | null
  geometria: GeoJSON.Geometry | null
  escuro: boolean
  aoClicar: (cod: string) => void
  foco: Foco | null
  /** imóveis que mudaram entre as duas últimas coletas */
  mudaram: { de: string; para: string; codigos: string[] } | null
  destacar: boolean
  mudarDestacar: (v: boolean) => void
}

function caixa(g: GeoJSON.Geometry): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  const andar = (c: unknown): void => {
    if (typeof (c as number[])[0] === 'number') {
      const [x, y] = c as number[]
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    } else (c as unknown[]).forEach(andar)
  }
  andar((g as GeoJSON.Polygon | GeoJSON.MultiPolygon).coordinates)
  return [x0, y0, x1, y1]
}

function adicionarCamadas(m: maplibregl.Map, uf: string, escuro: boolean) {
  const tema = escuro ? 'escuro' : 'claro'
  m.addSource('satelite', { type: 'raster', tiles: [SATELITE], tileSize: 256, maxzoom: 19,
                            attribution: 'Imagem: Esri, Maxar, Earthstar Geographics' })
  m.addLayer({ id: 'satelite', type: 'raster', source: 'satelite', layout: { visibility: 'none' } })
  const cor = ['match', ['get', 'status_imovel'],
    ...Object.entries(CORES_STATUS).flatMap(([s, c]) => [s, c[tema]]), '#888888'] as unknown as maplibregl.ExpressionSpecification
  m.addSource('imoveis', { type: 'vector', url: `pmtiles://${urlVersao(`${uf}/imoveis.pmtiles`)}` })
  m.addLayer({ id: 'imoveis-preenchimento', type: 'fill', source: 'imoveis', 'source-layer': 'imoveis',
               paint: { 'fill-color': cor, 'fill-opacity': 0.3 } })
  m.addLayer({ id: 'imoveis-contorno', type: 'line', source: 'imoveis', 'source-layer': 'imoveis',
               paint: { 'line-color': cor, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.3, 12, 1.2] } })
  const temas = `${uf}/temas.pmtiles`
  if (manifesto.arquivos[temas]) {
    m.addSource('temas', { type: 'vector', url: `pmtiles://${urlVersao(temas)}` })
    for (const t of Object.keys(TEMAS)) {
      const c = CORES_TEMA[t][tema]
      m.addLayer({ id: `tema-${t}`, type: 'fill', source: 'temas', 'source-layer': t,
                   layout: { visibility: 'none' }, paint: { 'fill-color': c, 'fill-opacity': 0.45, 'fill-outline-color': c } })
    }
  }
  m.addLayer({ id: 'mudou', type: 'line', source: 'imoveis', 'source-layer': 'imoveis',
               layout: { visibility: 'none' }, filter: ['literal', false],
               paint: { 'line-color': COR_MUDOU[tema], 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 12, 3] } })
  m.addSource('selecionado', { type: 'geojson', data: VAZIO })
  m.addLayer({ id: 'selecionado-fundo', type: 'fill', source: 'selecionado',
               paint: { 'fill-color': escuro ? '#ffffff' : '#111111', 'fill-opacity': 0.15 } })
  m.addLayer({ id: 'selecionado', type: 'line', source: 'selecionado',
               paint: { 'line-color': escuro ? '#ffffff' : '#111111', 'line-width': 3 } })
}

export function Mapa({ uf, limites, codigos, geometria, escuro, aoClicar, foco, mudaram, destacar, mudarDestacar }: Props) {
  const div = useRef<HTMLDivElement>(null)
  const mapa = useRef<maplibregl.Map | null>(null)
  const marcador = useRef<maplibregl.Marker | null>(null)
  const [ligados, setLigados] = useState<Tema[]>([])
  const [satelite, setSatelite] = useState(false)
  const atual = useRef({ codigos, geometria, escuro, aoClicar, ligados, satelite, mudaram, destacar })
  atual.current = { codigos, geometria, escuro, aoClicar, ligados, satelite, mudaram, destacar }
  const temTemas = Boolean(manifesto.arquivos[`${uf}/temas.pmtiles`])
  const estiloAplicado = useRef(escuro)

  function aplicar(m: maplibregl.Map) {
    if (!m.getLayer('imoveis-preenchimento')) return
    const filtro = (atual.current.codigos
      ? ['in', ['get', 'cod_imovel'], ['literal', atual.current.codigos]] : null) as FilterSpecification | null
    m.setFilter('imoveis-preenchimento', filtro)
    m.setFilter('imoveis-contorno', filtro)
    ;(m.getSource('selecionado') as GeoJSONSource).setData(atual.current.geometria ?? VAZIO)
    m.setLayoutProperty('satelite', 'visibility', atual.current.satelite ? 'visible' : 'none')
    const mud = atual.current.mudaram
    m.setFilter('mudou', (mud ? ['all', ['in', ['get', 'cod_imovel'], ['literal', mud.codigos]], ...(filtro ? [filtro] : [])]
                               : ['literal', false]) as FilterSpecification)
    m.setLayoutProperty('mudou', 'visibility', mud && atual.current.destacar ? 'visible' : 'none')
    for (const t of Object.keys(TEMAS)) {
      if (m.getLayer(`tema-${t}`))
        m.setLayoutProperty(`tema-${t}`, 'visibility', atual.current.ligados.includes(t as Tema) ? 'visible' : 'none')
    }
  }

  useEffect(() => {
    const m = new maplibregl.Map({
      container: div.current!, style: atual.current.escuro ? ESTILO.escuro : ESTILO.claro,
      bounds: limites, fitBoundsOptions: { padding: 24 }, attributionControl: { compact: true },
    })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left')
    m.on('style.load', () => { adicionarCamadas(m, uf, atual.current.escuro); aplicar(m) })
    m.on('click', 'imoveis-preenchimento', (e) => {
      const cod = e.features?.[0]?.properties?.cod_imovel
      if (cod) atual.current.aoClicar(cod)
    })
    m.on('mouseenter', 'imoveis-preenchimento', () => { m.getCanvas().style.cursor = 'pointer' })
    m.on('mouseleave', 'imoveis-preenchimento', () => { m.getCanvas().style.cursor = '' })
    mapa.current = m
    return () => m.remove()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uf])

  useEffect(() => {
    if (!mapa.current || estiloAplicado.current === escuro) return
    estiloAplicado.current = escuro
    mapa.current.setStyle(escuro ? ESTILO.escuro : ESTILO.claro)   // style.load recoloca as camadas
  }, [escuro])

  useEffect(() => { if (mapa.current) aplicar(mapa.current) }, [codigos, ligados, satelite, mudaram, destacar])

  useEffect(() => {
    const m = mapa.current
    if (!m || !foco) return
    marcador.current?.remove()
    marcador.current = null
    if (foco.ponto) {
      marcador.current = new maplibregl.Marker({ color: escuro ? '#ffffff' : '#111111' }).setLngLat(foco.ponto).addTo(m)
      m.flyTo({ center: foco.ponto, zoom: Math.max(m.getZoom(), 13) })
    } else if (foco.caixa) m.fitBounds(foco.caixa, { padding: 40 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foco])

  useEffect(() => {
    const m = mapa.current
    if (!m) return
    aplicar(m)
    if (geometria) m.fitBounds(caixa(geometria), { padding: 80, maxZoom: 15 })
  }, [geometria])

  return (
    <div className="relative h-full min-h-[24rem] w-full">
      <div ref={div} className="absolute! inset-0" role="region" aria-label="Mapa dos imóveis" />
      <div className="absolute bottom-10 left-2 grid gap-1.5 border bg-card/95 px-2 py-1.5 text-xs">
        <label className="flex min-h-6 cursor-pointer items-center gap-1.5 pointer-coarse:min-h-9">
          <input type="checkbox" className="size-3.5 accent-primary pointer-coarse:size-5" checked={satelite}
                 onChange={(e) => setSatelite(e.target.checked)} />
          Imagem de satélite
        </label>
        {mudaram && (
          <label className="flex min-h-6 cursor-pointer items-center gap-1.5 pointer-coarse:min-h-9">
            <input type="checkbox" className="size-3.5 accent-primary pointer-coarse:size-5" checked={destacar}
                   onChange={(e) => mudarDestacar(e.target.checked)} />
            <span aria-hidden className="size-2.5 border-2" style={{ borderColor: COR_MUDOU[escuro ? 'escuro' : 'claro'] }} />
            Mudou de {dataBR(mudaram.de)} para {dataBR(mudaram.para)} ({numeroBR(mudaram.codigos.length)})
          </label>
        )}
        <p className="font-semibold">Situação do cadastro</p>
        <ul aria-label="Legenda: situação do cadastro" className="grid gap-0.5">
          {Object.entries(STATUS).map(([s, nome]) => (
            <li key={s} className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5" style={{ background: `var(--status-${s.toLowerCase()})` }} />
              {nome}
            </li>
          ))}
        </ul>
        {temTemas && (
          <fieldset className="grid">
            <legend className="mb-0.5 font-semibold">Declarado no CAR</legend>
            {Object.entries(TEMAS).map(([t, { nome }]) => (
              <label key={t} className="flex min-h-6 cursor-pointer items-center gap-1.5 pointer-coarse:min-h-9">
                <input type="checkbox" className="size-3.5 accent-primary pointer-coarse:size-5"
                       checked={ligados.includes(t as Tema)}
                       onChange={(e) => setLigados((l) => e.target.checked ? [...l, t as Tema] : l.filter((x) => x !== t))} />
                <span aria-hidden className="size-2.5" style={{ background: CORES_TEMA[t][escuro ? 'escuro' : 'claro'] }} />
                {nome}
              </label>
            ))}
          </fieldset>
        )}
      </div>
    </div>
  )
}
