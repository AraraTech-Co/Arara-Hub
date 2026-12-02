// Texto do protocolo que o cliente recebe por WhatsApp ao abrir o chamado.
//
// É uma CÓPIA do texto montado no servidor (`POST /tickets` e "Reenviar
// acompanhamento", em routes.generated.ts). Não há como importar de lá: o
// handler é string. O teste `protocolo-canal.test.js` compara as três cópias
// e reprova se qualquer uma mudar sozinha.

export type CanalDoProtocolo = 'whatsapp' | 'nenhum';

/** Mesmo endereço do servidor: só o número, nunca o código. */
function linkDeAcompanhamento(numero: string): string {
  return 'https://suporte.arara-tech.com/acompanhar/?numero=' + encodeURIComponent(numero);
}

export function textoDoProtocolo(numero: string, codigo: string): string {
  return 'Seu chamado foi aberto: ' + numero + '\n\n'
    + 'Para acompanhar o andamento, é só abrir:\n'
    + linkDeAcompanhamento(numero) + '\n\n'
    + 'Seu código de acesso: ' + codigo + '\n\n'
    + 'Guarde esta mensagem — o código é só deste chamado.';
}

// Antes de criar, o número e o código ainda não existem. A prévia usa marcas
// que o encodeURIComponent não altera, e a tela troca cada uma por um rótulo.
const MARCA_NUMERO = '__NUMERO__';
const MARCA_CODIGO = '__CODIGO__';

export type TrechoDaPrevia = { texto: string; marcado: boolean };

export const ROTULO_NUMERO = '[número do chamado]';
export const ROTULO_CODIGO = '[código]';

/** O texto da prévia em trechos; os marcados são o que só existe depois de criar. */
export function previaDoProtocolo(): TrechoDaPrevia[] {
  const bruto = textoDoProtocolo(MARCA_NUMERO, MARCA_CODIGO);
  const trechos: TrechoDaPrevia[] = [];
  for (const parte of bruto.split(/(__NUMERO__|__CODIGO__)/)) {
    if (parte === MARCA_NUMERO) trechos.push({ texto: ROTULO_NUMERO, marcado: true });
    else if (parte === MARCA_CODIGO) trechos.push({ texto: ROTULO_CODIGO, marcado: true });
    else if (parte) trechos.push({ texto: parte, marcado: false });
  }
  return trechos;
}
