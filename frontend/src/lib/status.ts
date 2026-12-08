export const STATUS: Record<string, string> = { AT: 'Ativo', PE: 'Pendente', SU: 'Suspenso', CA: 'Cancelado' }

// cores dos imóveis no mapa e na tabela; contraste conferido na Tarefa 9
export const CORES_STATUS: Record<string, { claro: string; escuro: string }> = {
  AT: { claro: '#15803d', escuro: '#4ade80' },
  PE: { claro: '#b45309', escuro: '#fbbf24' },
  SU: { claro: '#b91c1c', escuro: '#f87171' },
  CA: { claro: '#57534e', escuro: '#a8a29e' },
}

export const API = 'https://inovacar-api.onrender.com'

export const dataBR = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
export const numeroBR = (n: number, casas = 0) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
