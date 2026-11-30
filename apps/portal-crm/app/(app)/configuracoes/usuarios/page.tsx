'use client'

import { useCallback, useEffect, useState } from 'react'
import { arara, useAuth } from '@/lib/arara'
import { Toast, type ToastState } from '@/components/crm/Toast'
import { ConfigTabs } from '../config-tabs'
import { LinhaUsuario } from './linha-usuario'

/** Perfis do CRM e o papel de cada um (contas e senhas ficam na platform auth). */
export default function UsuariosConfigPage() {
  const { profile, user, somenteLeitura } = useAuth()
  const [profiles, setProfiles] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [toast, setToast] = useState<ToastState>(null)
  const fecharToast = useCallback(() => setToast(null), [])

  useEffect(() => {
    arara
      .profiles()
      .then((r) => setProfiles(r.data || []))
      .catch((e) => setErro(e instanceof Error ? e.message : 'Erro desconhecido'))
      .finally(() => setLoading(false))
  }, [])

  // Papel cru: o `role` do useAuth chama gerente de admin, e a rota só aceita admin do CRM.
  const podeTrocar = !somenteLeitura && profile?.papel === 'admin'

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold text-gray-900">Configurações</h1>
      <ConfigTabs active="/configuracoes/usuarios" />
      <p className="text-sm text-gray-500">
        Usuários do CRM e o papel de cada um. Contas e senhas são geridas na Arara Platform.
        {podeTrocar ? '' : ' Só o admin do CRM troca papéis.'}
      </p>
      {erro ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Não foi possível carregar os usuários: {erro}
        </div>
      ) : loading ? (
        <p className="text-sm text-gray-500">Carregando…</p>
      ) : (
        <div className="bg-white rounded-xl border divide-y">
          {profiles.map((p) => (
            <LinhaUsuario
              key={String(p.id)}
              perfil={p}
              podeTrocar={podeTrocar}
              ehVoce={String(p.id) === String(user?.id ?? '')}
              aoTrocar={(papel, nome) => {
                setProfiles((l) => l.map((x) => (x.id === p.id ? { ...x, role: papel } : x)))
                setToast({ message: `Papel de ${nome} atualizado.`, type: 'success' })
              }}
              aoFalhar={(message) => setToast({ message, type: 'error' })}
            />
          ))}
        </div>
      )}
      <Toast toast={toast} onClose={fecharToast} />
    </div>
  )
}
