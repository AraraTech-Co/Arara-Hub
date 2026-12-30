/**
 * Quem é o cliente de um telefone: `resolveClientUserByPhone`.
 *
 * Há duas variantes, e a diferença é de COMPORTAMENTO, então virou o
 * parâmetro `comLid`:
 *
 *   `comLid: false` — 433 (GET /whatsapp/:id, função de topo) e 466 (POST
 *     /whatsapp/:id/identify, dentro do handler). Procura pelos 11 dígitos
 *     finais do telefone em ClientUser e depois em CompanyContact; um contato
 *     com `lid` casa quando os dígitos do `lid` são os do telefone.
 *
 *   `comLid: true` — 485 (a entrada, dentro do handler). Telefone que é LID
 *     salvo (`@lid` ou mais de 13 dígitos) NÃO é tratado como telefone: não
 *     procura em ClientUser e só casa o contato cadastrado com aquele LID.
 *     Aceita também o LID à parte (`lid`).
 *
 * As leituras são as da plataforma (ClientUser e CompanyContact inteiros, com
 * o teto dela; Unit e Company por id), na mesma ordem: o primeiro que casa,
 * na ordem da leitura, vence.
 */
import type { Contexto } from '../nucleo/contexto.js'
import { digitos, ehLidSalvo, finalDoTelefone } from './telefone.js'

type Obj = Record<string, any>

const NAO_IDENTIFICADO = () => ({
  identified: false,
  client_user_id: null,
  unit_id: null,
  company_id: null,
  company_contact_id: null,
  clientUser: null,
  unit: null,
  company: null,
})

export type OpcoesIdentificar = { comLid: false } | { comLid: true; lid?: unknown }

export async function resolverClientePorTelefone(ctx: Pick<Contexto, 'plat'>, phone: unknown, op: OpcoesIdentificar): Promise<Obj> {
  const { ClientUser, Unit, Company, CompanyContact: Contact } = ctx.plat.models
  let tail: string
  let lidBusca = ''
  if (op.comLid) {
    const semTel = ehLidSalvo(phone)
    lidBusca = digitos(op.lid, 'nenhum') || (semTel ? digitos(phone, 'nenhum') : '')
    tail = semTel ? '' : finalDoTelefone(phone)
    if (!tail && !lidBusca) return NAO_IDENTIFICADO()
  } else {
    tail = finalDoTelefone(phone)
    if (!tail) return NAO_IDENTIFICADO()
  }

  // 1) ClientUser (oficial Fase 2). Na variante com LID, só com telefone.
  if (ClientUser && (!op.comLid || tail)) {
    const users = ((await ClientUser.findMany({})) || []) as Obj[]
    for (const u of users) {
      if (u.active === false) continue
      const ut = finalDoTelefone(u.whatsapp)
      if (!ut) continue
      if (ut === tail || digitos(u.whatsapp, 'nenhum').slice(-11) === tail) {
        const unitId = u.unit_id || u.unitId || null
        let companyId = u.company_id || u.companyId || null
        let unit: Obj | null = null
        let company: Obj | null = null
        if (Unit && unitId) {
          try { unit = (await Unit.findById(String(unitId))) as Obj | null } catch { /* sem unidade */ }
          if (unit && !companyId) companyId = unit.company_id || unit.companyId || null
        }
        if (Company && companyId) {
          try { company = (await Company.findById(String(companyId))) as Obj | null } catch { /* sem empresa */ }
        }
        return {
          identified: true,
          client_user_id: u.id,
          unit_id: unitId,
          company_id: companyId,
          company_contact_id: null,
          clientUser: {
            id: u.id,
            name: u.name || null,
            whatsapp: u.whatsapp || null,
            email: u.email || null,
            roleTitle: u.role_title || u.roleTitle || null,
          },
          unit: unit ? { id: unit.id, name: unit.name || null, whatsapp: unit.whatsapp || null } : null,
          company: company ? { id: company.id, name: company.name || null } : null,
        }
      }
    }
  }

  // 2) CompanyContact (legado), inclusive pelo LID (15/09/2026).
  if (Contact) {
    const contacts = ((await Contact.findMany({})) || []) as Obj[]
    for (const c of contacts) {
      if (c.active === false) continue
      const ct = finalDoTelefone(c.whatsapp || c.phone)
      const casaLid = op.comLid
        ? !!c.lid && !!lidBusca && digitos(c.lid, 'nenhum') === lidBusca
        : !!c.lid && digitos(c.lid, 'nenhum') === digitos(phone, 'nenhum')
      if (!casaLid && (!ct || !tail || ct !== tail)) continue
      const cid = c.company_id || c.companyId || null
      const uid2 = c.unit_id || c.unitId || null
      let company2: Obj | null = null
      let unit2: Obj | null = null
      if (Company && cid) { try { company2 = (await Company.findById(String(cid))) as Obj | null } catch { /* sem empresa */ } }
      if (Unit && uid2) { try { unit2 = (await Unit.findById(String(uid2))) as Obj | null } catch { /* sem unidade */ } }
      return {
        identified: true,
        client_user_id: null,
        unit_id: uid2,
        company_id: cid,
        company_contact_id: c.id,
        clientUser: null,
        unit: unit2 ? { id: unit2.id, name: unit2.name || null, whatsapp: unit2.whatsapp || null } : null,
        company: company2 ? { id: company2.id, name: company2.name || null } : null,
        legacyContact: { id: c.id, name: c.name || null, whatsapp: c.whatsapp || c.phone || null },
      }
    }
  }
  return NAO_IDENTIFICADO()
}
