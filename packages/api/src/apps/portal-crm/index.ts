/** Static routes for portal-crm */
import { registerAppRoutes } from '../../lib/static-registry.js'
import { aplicarGuardaDeLeitura } from './guarda-leitura.js'
import { aplicarGuardasDePermissao } from './guarda-permissoes.js'
import { rotasDoFunil } from './funil.js'
import { rotasDasListas, semAsListasGeradas } from './listas.js'
import { rotasDaBusca } from './busca.js'
import { rotasDoResumoGestao } from './resumo-gestao.js'
import { rotasDaSenhaDaEquipe } from './senha-equipe.js'
import { rotasDoSiteContato } from './site-contato.js'
import { rotasDoSiteFormulario } from './site-formulario.js'
import { PortalCrmRoutes as rotasGeradas } from './routes.generated.js'

const PortalCrmRoutes = aplicarGuardaDeLeitura(
  aplicarGuardasDePermissao([...semAsListasGeradas(rotasGeradas), ...rotasDasListas, ...rotasDaBusca, ...rotasDoFunil, ...rotasDoResumoGestao, ...rotasDoSiteContato, ...rotasDoSiteFormulario, ...rotasDaSenhaDaEquipe]),
)

export function loadPortalCrmRoutes() {
  registerAppRoutes('portal-crm', PortalCrmRoutes)
  return PortalCrmRoutes
}

export { PortalCrmRoutes }
