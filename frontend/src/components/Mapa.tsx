import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { FilterSpecification, GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Protocol } from 'pmtiles'
import { urlVersao } from '@/lib/dados'
import { CORES_STATUS, STATUS } from '@/lib/status'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

// no build o MapLibre não acha o próprio worker (calcula o caminho a partir do módulo, que o bundler move)
maplibregl.setWorkerUrl(workerUrl)
maplibregl.addProtocol('pmtiles', new Protocol().tile)

const ESTILO = {
  claro: 'https://tiles.openfreemap.org/styles/positron',
  escuro: 'https://tiles.openfreemap.org/styles/dark',
}
const VAZIO: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

type Props = {
  uf: string
  limites: [number, number, number, number]
  codigos: string[] | null
  geometria: GeoJSON.Geometry | null
  escuro: boolean
  aoClicar: (cod: string) => void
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
  const cor = ['match', ['get', 'status_imovel'],
    ...Object.entries(CORES_STATUS).flatMap(([s, c]) => [s, c[tema]]), '#888888'] as unknown as maplibregl.ExpressionSpecification
  m.addSource('imoveis', { type: 'vector', url: `pmtiles://${urlVersao(`${uf}/imoveis.pmtiles`)}` })
  m.addLayer({ id: 'imoveis-preenchimento', type: 'fill', source: 'imoveis', 'source-layer': 'imoveis',
               paint: { 'fill-color': cor, 'fill-opacity': 0.3 } })
  m.addLayer({ id: 'imoveis-contorno', type: 'line', source: 'imoveis', 'source-layer': 'imoveis',
               paint: { 'line-color': cor, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.3, 12, 1.2] } })
  m.addSource('selecionado', { type: 'geojson', data: VAZIO })
  m.addLayer({ id: 'selecionado', type: 'line', source: 'selecionado',
               paint: { 'line-color': escuro ? '#ffffff' : '#111111', 'line-width': 3 } })
}

export function Mapa({ uf, limites, codigos, geometria, escuro, aoClicar }: Props) {
  const div = useRef<HTMLDivElement>(null)
  const mapa = useRef<maplibregl.Map | null>(null)
  const atual = useRef({ codigos, geometria, escuro, aoClicar })
  atual.current = { codigos, geometria, escuro, aoClicar }
  const estiloAplicado = useRef(escuro)

  function aplicar(m: maplibregl.Map) {
    if (!m.getLayer('imoveis-preenchimento')) return
    const filtro = (atual.current.codigos
      ? ['in', ['get', 'cod_imovel'], ['literal', atual.current.codigos]] : null) as FilterSpecification | null
    m.setFilter('imoveis-preenchimento', filtro)
    m.setFilter('imoveis-contorno', filtro)
    ;(m.getSource('selecionado') as GeoJSONSource).setData(atual.current.geometria ?? VAZIO)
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

  useEffect(() => { if (mapa.current) aplicar(mapa.current) }, [codigos])

  useEffect(() => {
    const m = mapa.current
    if (!m) return
    aplicar(m)
    if (geometria) m.fitBounds(caixa(geometria), { padding: 80, maxZoom: 15 })
  }, [geometria])

  return (
    <div className="relative h-full min-h-[24rem] w-full">
      <div ref={div} className="absolute! inset-0" role="region" aria-label="Mapa dos imóveis" />
      <ul aria-label="Legenda" className="absolute bottom-10 left-2 grid gap-0.5 border bg-card/95 px-2 py-1.5 text-xs">
        {Object.entries(STATUS).map(([s, nome]) => (
          <li key={s} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5" style={{ background: `var(--status-${s.toLowerCase()})` }} />
            {nome}
          </li>
        ))}
      </ul>
    </div>
  )
}
