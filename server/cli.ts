import { all, db, migrate } from './db.ts'
import { seed } from './seed.ts'

const cmd = process.argv[2]
if (cmd === 'reset') {
  // Apaga só as tabelas do banco do próprio Atende.
  db.exec('PRAGMA foreign_keys=OFF')
  for (const t of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")) db.exec(`DROP TABLE "${t.name}"`)
  db.exec('PRAGMA foreign_keys=ON')
}
const applied = migrate()
console.log(applied.length ? `Migrations aplicadas: ${applied.join(', ')}` : 'Banco já atualizado')
if (cmd === 'seed' || cmd === 'reset') { seed(); console.log('Dados de demonstração criados') }
