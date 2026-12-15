import { Loader2, LocateFixed, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { interpretar } from '@/lib/busca'
import { buscarTexto, noPonto } from '@/lib/dados'
import { numeroBR } from '@/lib/status'

type Props = {
  selecionar: (cod: string) => void
  escolherMunicipio: (cod: number) => void
  /** mostra o ponto procurado no mapa */
  marcar: (lon: number, lat: number) => void
}

type Resposta =
  | { tipo: 'ponto'; cods: string[] }
  | { tipo: 'texto'; municipios: { cod: number; municipio: string }[]; imoveis: { cod_imovel: string; municipio: string; area: number }[]; mais: boolean }
  | { tipo: 'erro'; msg: string }

const botaoLista = 'w-full truncate py-1 text-left pointer-coarse:py-2.5 text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function Busca({ selecionar, escolherMunicipio, marcar }: Props) {
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState<'busca' | 'gps' | null>(null)
  const [resposta, setResposta] = useState<Resposta | null>(null)

  async function procurarPonto(lon: number, lat: number) {
    marcar(lon, lat)
    const cods = await noPonto(lon, lat)
    if (cods.length === 1) selecionar(cods[0])
    setResposta({ tipo: 'ponto', cods })
  }

  async function buscar(e: React.FormEvent) {
    e.preventDefault()
    const c = interpretar(texto)
    if (!c) { setResposta({ tipo: 'erro', msg: 'Coordenada fora do intervalo válido.' }); return }
    setOcupado('busca')
    try {
      if (c.tipo === 'ponto') { await procurarPonto(c.lon, c.lat); return }
      const r = await buscarTexto(c.q)
      // um único resultado: vai direto, sem pedir mais um clique
      if (r.imoveis.length === 1 && r.municipios.length === 0) selecionar(r.imoveis[0].cod_imovel)
      else if (r.municipios.length === 1 && r.imoveis.length === 0) escolherMunicipio(r.municipios[0].cod)
      setResposta({ tipo: 'texto', ...r })
    } catch (erro) {
      setResposta({ tipo: 'erro', msg: `A busca falhou: ${erro}` })
    } finally {
      setOcupado(null)
    }
  }

  function ondeEstou() {
    if (!navigator.geolocation) { setResposta({ tipo: 'erro', msg: 'Este navegador não informa a localização.' }); return }
    setOcupado('gps')
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try { await procurarPonto(coords.longitude, coords.latitude) }
        catch (erro) { setResposta({ tipo: 'erro', msg: `A busca falhou: ${erro}` }) }
        finally { setOcupado(null) }
      },
      (erro) => {
        setOcupado(null)
        setResposta({ tipo: 'erro', msg: erro.code === erro.PERMISSION_DENIED
          ? 'A localização não foi autorizada no navegador.' : 'Não foi possível obter a localização.' })
      },
      { enableHighAccuracy: true, timeout: 15_000 })
  }

  return (
    <div className="grid gap-1.5">
      <form role="search" className="grid gap-1" onSubmit={buscar}>
        <Label htmlFor="busca">Procurar um imóvel</Label>
        <div className="flex gap-1">
          <Input id="busca" value={texto} spellCheck={false} aria-describedby="busca-ajuda"
                 onChange={(e) => { setTexto(e.target.value); setResposta(null) }}
                 placeholder="Município, código ou coordenada" />
          <Button type="submit" size="icon" className="size-9 shrink-0" aria-label="Procurar"
                  disabled={texto.trim() === '' || ocupado !== null}>
            {ocupado === 'busca' ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                                 : <Search className="size-4" aria-hidden />}
          </Button>
        </div>
        <p id="busca-ajuda" className="text-xs text-muted-foreground">
          Exemplos: <span className="font-mono">Caracaraí</span>, um pedaço do código do recibo do CAR
          (<span className="font-mono">0A698D</span>), uma coordenada (<span className="font-mono">2.82, -60.67</span>) ou um link do Google Maps.
        </p>
      </form>
      <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={ondeEstou}
              disabled={ocupado !== null}>
        {ocupado === 'gps' ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                           : <LocateFixed className="size-4" aria-hidden />}
        Qual CAR está onde estou?
      </Button>

      <div role="status" className="grid gap-1 text-xs empty:hidden">
        {resposta?.tipo === 'erro' && <p className="text-destructive">{resposta.msg}</p>}
        {resposta?.tipo === 'ponto' && (
          resposta.cods.length === 0 ? <p>Nenhum CAR declarado neste ponto. O ponto está marcado no mapa.</p>
          : resposta.cods.length === 1 ? <p>Este ponto está dentro do CAR <span className="font-mono">{resposta.cods[0]}</span>.</p>
          : <>
              <p>Este ponto está dentro de {resposta.cods.length} cadastros que se sobrepõem:</p>
              <ul>{resposta.cods.map((c) => (
                <li key={c}><button type="button" className={`${botaoLista} font-mono`} onClick={() => selecionar(c)}>{c}</button></li>
              ))}</ul>
            </>
        )}
        {resposta?.tipo === 'texto' && (
          resposta.municipios.length + resposta.imoveis.length === 0
            ? <p>Nada encontrado. Confira a grafia, ou procure pelo lugar: clique no mapa ou cole a coordenada.</p>
            : <>
                {resposta.municipios.length > 0 && (
                  <ul aria-label="Municípios">{resposta.municipios.map((m) => (
                    <li key={m.cod}><button type="button" className={botaoLista} onClick={() => escolherMunicipio(m.cod)}>
                      Ver os imóveis de {m.municipio}</button></li>
                  ))}</ul>
                )}
                {resposta.imoveis.length > 0 && (
                  <ul aria-label="Imóveis">{resposta.imoveis.map((i) => (
                    <li key={i.cod_imovel} className="flex justify-between gap-2">
                      <button type="button" className={`${botaoLista} font-mono`} onClick={() => selecionar(i.cod_imovel)}>{i.cod_imovel}</button>
                      <span className="shrink-0 self-center text-muted-foreground">{i.municipio}, <span className="font-mono">{numeroBR(i.area, 0)} ha</span></span>
                    </li>
                  ))}</ul>
                )}
                {resposta.mais && <p className="text-muted-foreground">Há mais imóveis com esse trecho. Digite mais caracteres do código.</p>}
              </>
        )}
      </div>
    </div>
  )
}
