import 'dotenv/config'
import { createHash } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  CAMPOS_EM_DISCO,
  gravarDataUri,
  lerArquivo,
  marcadorDaChave,
  removerArquivo,
} from '../lib/arquivos-em-disco.js'

type Opcoes = { aplicar: boolean; modelo: string; limite: number; pausaMs: number }

function lerOpcoes(argv: string[]): Opcoes {
  const valor = (nome: string, padrao: string) =>
    argv.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3) ?? padrao
  return {
    aplicar: argv.includes('--aplicar'),
    modelo: valor('modelo', 'todos'),
    limite: Number(valor('limite', '0')) || 0,
    pausaMs: Number(valor('pausa-ms', '25')),
  }
}

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Resultado = { migrados: number; bytes: number; pulados: number; falhas: number }

async function migrarCampo(
  prisma: PrismaClient,
  modelName: string,
  campo: string,
  opcoes: Opcoes,
): Promise<Resultado> {
  const total: Resultado = { migrados: 0, bytes: 0, pulados: 0, falhas: 0 }
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM model_records WHERE model_name = ${modelName} ORDER BY created_at ASC`
  console.log(`${modelName}.${campo}: ${ids.length} registros`)

  for (const { id } of ids) {
    if (opcoes.limite && total.migrados >= opcoes.limite) break
    const linha = await prisma.$queryRaw<{ v: string | null }[]>`
      SELECT data->>${campo} AS v FROM model_records WHERE id = ${id}`
    const original = linha[0]?.v
    if (typeof original !== 'string' || !original.startsWith('data:')) {
      total.pulados++
      continue
    }

    try {
      if (!opcoes.aplicar) {
        total.migrados++
        total.bytes += Math.floor((original.length * 3) / 4)
        continue
      }
      const gravado = await gravarDataUri(original)
      const relido = createHash('sha256').update(await lerArquivo(gravado.chave)).digest('hex')
      if (relido !== gravado.sha256) throw new Error('hash do arquivo relido difere do gravado')

      const md5 = createHash('md5').update(original).digest('hex')
      const marcador = marcadorDaChave(gravado.chave)
      const atualizados = await prisma.$executeRaw`
        UPDATE model_records
           SET data = jsonb_set(data, ARRAY[${campo}], to_jsonb(${marcador}::text))
         WHERE id = ${id} AND md5(data->>${campo}) = ${md5}`
      if (atualizados !== 1) {
        await removerArquivo(gravado.chave)
        throw new Error('registro mudou durante a migração; arquivo descartado')
      }
      total.migrados++
      total.bytes += gravado.bytes
      if (total.migrados % 100 === 0) {
        console.log(`  ${total.migrados} migrados (${(total.bytes / 1048576).toFixed(0)} MB)`)
      }
    } catch (erro) {
      total.falhas++
      console.error(`  falha em ${id}: ${(erro as Error).message}`)
    }
    if (opcoes.pausaMs > 0) await dormir(opcoes.pausaMs)
  }
  return total
}

async function main() {
  const opcoes = lerOpcoes(process.argv.slice(2))
  const prisma = new PrismaClient()
  console.log(opcoes.aplicar ? 'MODO: APLICAR' : 'MODO: simulação (use --aplicar para gravar)')
  let falhas = 0
  try {
    for (const [modelName, campos] of Object.entries(CAMPOS_EM_DISCO)) {
      if (opcoes.modelo !== 'todos' && opcoes.modelo !== modelName) continue
      for (const campo of campos) {
        const r = await migrarCampo(prisma, modelName, campo, opcoes)
        falhas += r.falhas
        console.log(
          `${modelName}.${campo}: ${r.migrados} migrados, ${r.pulados} já fora do banco ou sem arquivo, ${r.falhas} falhas, ${(r.bytes / 1048576).toFixed(1)} MB`,
        )
      }
    }
  } finally {
    await prisma.$disconnect()
  }
  if (falhas > 0) process.exit(1)
}

main().catch((erro) => {
  console.error(erro)
  process.exit(1)
})
