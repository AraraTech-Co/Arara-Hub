/**
 * Quem tem a entrada no Horas (membership) e ainda não tem cadastro
 * (StaffProfile) recebe do GET /users/me um perfil mínimo, marcado com
 * `cadastro_incompleto`. O `loadHorasAppUser` leva a marca para
 * `user.cadastroIncompleto`. Sem cadastro não há tarifa: o financeiro não é
 * pedido ao servidor e a tela mostra o aviso.
 */
export const AVISO_CADASTRO_INCOMPLETO =
  'Seu cadastro no Gestão de Horas ainda não foi completado. O financeiro aparece quando um administrador completar o cadastro em Usuários.';

export function cadastroIncompleto(user) {
  return user?.cadastroIncompleto === true;
}
