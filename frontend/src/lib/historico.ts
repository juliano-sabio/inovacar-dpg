import { numeroBR, STATUS } from './status'

type Mudanca = Record<string, unknown>

const ha = (v: unknown) => `${numeroBR(Number(v), 2)} ha`

/** Uma mudança entre duas coletas, em linguagem simples. */
export function frase({ campo, valor_de: de, valor_para: para }: Mudanca): string {
  switch (campo) {
    case 'status_imovel':
      return `Situação do cadastro passou de ${STATUS[de as string] ?? de} para ${STATUS[para as string] ?? para}.`
    case 'area': {
      const d = Number(para) - Number(de)
      if (Math.abs(d) < 0.005) return 'Área declarada mudou menos de 0,01 ha.'
      return `Área declarada passou de ${ha(de)} para ${ha(para)} (${d < 0 ? '−' : '+'}${ha(Math.abs(d))}).`
    }
    case 'condicao': return `Condição passou de “${de}” para “${para}”.`
    case 'geometria': return 'Perímetro redesenhado.'
    case 'entrada': return 'Entrou no Sicar.'
    case 'saida': return 'Saiu do Sicar.'
    case 'registros_repetidos': return `Registros repetidos na fonte passaram de ${de} para ${para}.`
    default: return `${campo}: ${de} → ${para}.`
  }
}
