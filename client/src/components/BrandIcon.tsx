import { Plug } from 'lucide-react'

// Um logotipo oficial por integração, em src/brands/<chave>.svg. São arquivos do projeto, embutidos no build: nada vem de fora.
// `fill="currentColor"` acompanha o tema claro e escuro. Logotipos com cores próprias ficam como vieram da marca.
const LOGOS = import.meta.glob<string>('../brands/*.svg', { eager: true, query: '?raw', import: 'default' })

/** Decorativo: o nome da marca sempre aparece ao lado. */
export function BrandIcon({ brand, size = 36 }: { brand: string; size?: number }) {
  const svg = LOGOS[`../brands/${brand}.svg`]; const box = { width: size, height: size }
  if (!svg) return <span className="ic brand" aria-hidden="true" style={box}><Plug size={size / 2} /></span>
  return <span className="ic brand" aria-hidden="true" style={box} dangerouslySetInnerHTML={{ __html: svg }} />
}
