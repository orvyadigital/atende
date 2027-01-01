import type { Item } from './ui.tsx'

export const PRIORITY = ['Sem prioridade', 'Baixa', 'Média', 'Alta', 'Urgente']
const COLOR = ['', '#d9a400', '#ed621d', '#d92d20', '#b42318']
/** Barras que crescem com o nível. O nome vem sempre no texto ao lado ou no rótulo do botão. */
export function PriorityIcon({ level, size = 15 }: { level: number; size?: number }) {
  if (level === 4) return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill={COLOR[4]} /><path d="M8 4.5v4.2M8 11v.4" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" /></svg>
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">{[1, 2, 3].map((n) => <rect key={n} x={1.5 + (n - 1) * 4.7} y={12 - n * 3} width="3.4" height={2 + n * 3} rx="1" fill={level ? COLOR[level] : 'currentColor'} opacity={level >= n ? 1 : 0.28} />)}</svg>
}
export const priorityItems = (current: number, onPick: (level: number) => void): Item[] => [4, 3, 2, 1, 0].map((n) => ({ label: PRIORITY[n], icon: <PriorityIcon level={n} />, checked: current === n, onSelect: () => onPick(n) }))
