/** O que a pessoa digitou na busca: um ponto (coordenada ou link de mapa) ou um texto (código, município). */
export type Consulta = { tipo: 'ponto'; lon: number; lat: number } | { tipo: 'texto'; q: string }

const NUM = String.raw`[-+]?\d+(?:[.,]\d+)?`

/** Graus, minutos e segundos: 2°49'48"N, 60 40 12 W, 2°49.8'S… */
const DMS = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*['′]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:"|″|'')\s*)?([NSLOEW])`, 'gi')

const n = (s: string) => Number(s.replace(',', '.'))

function ponto(lat: number, lon: number): Consulta | null {
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) [lat, lon] = [lon, lat]   // colaram "lon, lat"
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { tipo: 'ponto', lat, lon }
}

export function interpretar(texto: string): Consulta | null {
  const t = texto.trim()
  if (t === '') return null

  // links do Google Maps, OpenStreetMap e similares: @lat,lon / q=lat,lon / ll=lat,lon / #map=z/lat/lon
  const link = t.match(new RegExp(String.raw`(?:@|[?&](?:q|ll|query|center)=)(${NUM}),\s*(${NUM})`)) ??
               t.match(new RegExp(String.raw`#map=\d+(?:\.\d+)?/(${NUM})/(${NUM})`))
  if (link) return ponto(Number(link[1]), Number(link[2]))

  const dms = [...t.matchAll(DMS)]
  if (dms.length === 2) {
    let lat: number | undefined, lon: number | undefined
    for (const [, g, m, s, h] of dms) {
      const v = n(g) + (m ? n(m) / 60 : 0) + (s ? n(s) / 3600 : 0)
      const hemi = h.toUpperCase()
      if (hemi === 'N' || hemi === 'S') lat = hemi === 'S' ? -v : v
      else lon = hemi === 'O' || hemi === 'W' ? -v : v
    }
    if (lat !== undefined && lon !== undefined) return ponto(lat, lon)
  }

  // dois números decimais: "-2.83, -60.67", "-2.83 -60.67", "-2,83; -60,67"
  const par = t.match(new RegExp(String.raw`^(${NUM})\s*[,;\s]\s*(${NUM})$`))
  if (par && /[.,]\d/.test(t)) return ponto(n(par[1]), n(par[2]))

  return { tipo: 'texto', q: t }
}
