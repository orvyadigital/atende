import { useApi, type Row } from '../lib/api.ts'
import { useLive, useStore } from '../lib/store.tsx'
import { Avatar, Badge, PanelHead, Spinner, Table } from '../components/ui.tsx'
import { Kpis } from '../components/charts.tsx'
import { duration } from '../lib/format.ts'

/** Painel em tempo real: volume e capacidade da equipe agora. */
export function Dashboard() {
  const r = useApi<Row>('/api/reports?days=1'); const { boot } = useStore(); useLive((e) => { if (e.type !== 'typing') void r.reload() }); const d = r.data
  return <section className="panel main"><PanelHead title="Painel" ><Badge color="green">Ao vivo</Badge></PanelHead><div className="scroll pad">{!d ? <Spinner /> : <div className="stack page">
    <Kpis items={[['Abertas', d.current.open], ['Sem responsável', d.current.unassigned], ['Esperando resposta', d.current.waiting], ['Adiadas', d.current.snoozed], ['Novas em 24 h', d.now.new], ['Primeira resposta em 24 h', duration(d.now.first_reply)]].map(([label, value]) => ({ label: String(label), value }))} />
    <h2>Equipes</h2><Table head={['Equipe', { label: 'Abertas', right: true }, { label: 'Sem responsável', right: true }, { label: 'Fechadas em 24 h', right: true }]} empty={<p className="muted">Nenhuma equipe criada.</p>} rows={d.teams.map((t: Row) => ({ key: t.id, cells: [`${t.emoji} ${t.name}`, t.open, t.unassigned, t.closed] }))} />
    <h2>Pessoas</h2><Table head={['Nome', 'Status', { label: 'Abertas', right: true }, { label: 'Respostas em 24 h', right: true }, { label: 'Fechadas em 24 h', right: true }]} rows={d.members.map((m: Row) => { const on = boot.members.find((x: Row) => x.id === m.id)?.online; return { key: m.id, cells: [<span className="row strong"><Avatar name={m.name} id={m.id} status={m.away ? 'away' : on ? 'on' : 'off'} />{m.name}</span>, m.away ? 'Ausente' : on ? 'Online' : 'Offline', m.open, m.replies, m.closed] } })} />
  </div>}</div></section>
}
