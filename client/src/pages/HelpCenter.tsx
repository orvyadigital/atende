import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Search } from 'lucide-react'
import { post, useApi, type Row } from '../lib/api.ts'
import { date } from '../lib/format.ts'
import { Markdown } from '../lib/md.tsx'
import { Empty, Spinner } from '../components/ui.tsx'

export default function HelpCenter() {
  const { slug, id } = useParams(); const h = useApi<Row>(`/api/help/${slug}`); const a = useApi<Row>(id ? `/api/help/${slug}/articles/${id}` : null); const [q, setQ] = useState(''); const r = useApi<Row>(q.trim().length > 1 ? `/api/help/${slug}?q=${encodeURIComponent(q)}` : null); const [voted, setVoted] = useState(false); useEffect(() => { setVoted(false); setQ('') }, [id])
  useEffect(() => { if (h.data) document.title = `${a.data && id ? `${a.data.title} · ` : ''}Ajuda ${h.data.name}` }, [h.data, a.data, id])
  useEffect(() => { if (!h.data || document.getElementById('atende-root')) return; const s = document.createElement('script'); s.src = '/widget.js'; s.dataset.key = h.data.widget_key; document.body.append(s) }, [h.data?.widget_key])
  if (h.error) return <div className="hc"><Empty title="Central de ajuda não encontrada">Confira o endereço ou fale com a empresa.</Empty></div>
  if (!h.data) return <Spinner />
  const search = q.trim().length > 1
  return <div className="hc"><header className="hc-hero" style={{ background: h.data.color ?? '#222' }}><Link to={`/help/${slug}`} className="strong">{h.data.name}</Link>{!id && <h1>{h.data.title}</h1>}<label className="search" style={id ? { marginTop: 24 } : {}}><Search size={18} /><input type="search" aria-label="Pesquisar artigos" placeholder="Pesquisar artigos" value={q} onChange={(e) => setQ(e.target.value)} /></label></header>
    <main className="hc-body">{search ? <div className="stack">{!r.data?.results ? <Spinner /> : r.data.results.length ? r.data.results.map((x: Row) => <Link key={x.id} className="card" to={`/help/${slug}/articles/${x.id}`} onClick={() => setQ('')}><h2>{x.title}</h2><p className="muted">{x.excerpt}</p></Link>) : <Empty title="Nenhum artigo encontrado">Tente outras palavras ou fale com a equipe pelo chat.</Empty>}</div> :
      id ? a.error ? <Empty title="Artigo não encontrado" action={<Link className="btn" to={`/help/${slug}`}>Ver todos</Link>} /> : !a.data ? <Spinner /> : <article className="stack measure"><p className="muted"><Link className="link" to={`/help/${slug}`}>Todas as coleções</Link>{a.data.collection_name && ` / ${a.data.collection_name}`}</p><h1 className="serif">{a.data.title}</h1><p className="muted">Atualizado em {date(a.data.updated_at)}</p><div style={{ fontSize: 16, lineHeight: '26px' }}><Markdown text={a.data.body} /></div><div className="card row wrap" style={{ marginTop: 24 }}>{voted ? <span>Obrigado pela resposta!</span> : <><span className="grow">Este artigo ajudou?</span>{[['Sim', true], ['Não', false]].map(([l, v]) => <button key={String(l)} className="btn" onClick={() => { setVoted(true); void post(`/api/help/${slug}/articles/${id}/feedback`, { helpful: v }).catch(() => {}) }}>{l as string}</button>)}</>}</div></article> :
        h.data.collections.length ? <div className="stack">{h.data.collections.map((c: Row) => <section key={c.id} className="card"><h2>{c.icon} {c.name}</h2><p className="muted">{c.description}</p><ul style={{ marginTop: 12 }}>{c.articles.map((x: Row) => <li key={x.id}><Link className="menu-item" style={{ margin: '0 -10px' }} to={`/help/${slug}/articles/${x.id}`}><span className="grow">{x.title}</span><span className="muted">→</span></Link></li>)}</ul></section>)}</div> : <Empty title="Ainda não há artigos">Fale com a equipe pelo chat.</Empty>}</main></div>
}
