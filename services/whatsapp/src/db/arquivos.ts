/**
 * Campo de arquivo (o `media_data` da mensagem): no banco fica o marcador
 * `arquivo:<chave>`, e quem lê recebe a URL assinada — exatamente o que a
 * camada de models da API faz hoje (`comArquivosEmDisco`). Quem grava pode
 * mandar data-URI ou URL assinada, e o conversor guarda o marcador.
 *
 * O conversor de verdade usa `packages/api/src/lib/arquivos-em-disco.ts` e é
 * instalado na subida (`plataforma/real.ts`). Sem instalar (testes), o valor
 * passa como está, que é o que a camada em memória da bancada também faz.
 */
export type ConversorDeArquivos = {
  paraLer: (valor: unknown) => unknown
  paraGravar: (valor: unknown) => Promise<unknown>
}

const IDENTIDADE: ConversorDeArquivos = { paraLer: (v) => v, paraGravar: async (v) => v }
let atual: ConversorDeArquivos = IDENTIDADE

export function instalarConversorDeArquivos(c: ConversorDeArquivos): void {
  atual = c
}

export function conversorDeArquivos(): ConversorDeArquivos {
  return atual
}
