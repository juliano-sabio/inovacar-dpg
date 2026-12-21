export const STATUS: Record<string, string> = { AT: 'Ativo', PE: 'Pendente', SU: 'Suspenso', CA: 'Cancelado' }

// cores dos imóveis no mapa e na tabela; contraste conferido na Tarefa 9
export const CORES_STATUS: Record<string, { claro: string; escuro: string }> = {
  AT: { claro: '#157a39', escuro: '#4ade80' },
  PE: { claro: '#a84f08', escuro: '#fbbf24' },
  SU: { claro: '#b91c1c', escuro: '#f87171' },
  CA: { claro: '#57534e', escuro: '#a8a29e' },
}

// temas no mapa: as cores --serie-1, -7, -3 e -5 do index.css, longe das cores de status
export const CORES_TEMA: Record<string, { claro: string; escuro: string }> = {
  app: { claro: '#257de0', escuro: '#338ced' },
  reserva_legal: { claro: '#6a4ce2', escuro: '#9887ef' },
  vegetacao_nativa: { claro: '#00a484', escuro: '#00a888' },
  area_consolidada: { claro: '#ea6299', escuro: '#e24d8b' },
}

export const API = 'https://inovacar-api.onrender.com'

export const dataBR = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
/** Dias inteiros entre a data (AAAA-MM-DD) e hoje. */
export const diasDesde = (iso: string, hoje = new Date()) =>
  Math.floor((hoje.getTime() - new Date(`${iso.slice(0, 10)}T12:00:00`).getTime()) / 86_400_000)
export const numeroBR = (n: number, casas = 0) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
