// Monta o literal de GET /finance/resumo-gestao: o wrapper legível
// (finance-resumo-gestao-controller.js) + a cópia do Financeiro (finance-controller.js) renomeada
// para `_financeiro`. Grava/atualiza a rota no fim do routes.generated.ts do Horas.
//   node packages/api/scripts/portal-horas/gerar-finance-resumo-gestao.mjs            grava
//   node packages/api/scripts/portal-horas/gerar-finance-resumo-gestao.mjs --conferir sai 1 se o arquivo não bate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const GERADO = path.resolve(AQUI, '../../src/apps/portal-horas/routes.generated.ts');
const MARCA = '  // 94 finance GET /finance/resumo-gestao (central-gestao)\n';

export function codigo() {
  const fin = fs.readFileSync(path.join(AQUI, 'finance-controller.js'), 'utf8');
  const de = 'async function handler(ctx) {';
  const fim = 'module.exports = { handler };\n';
  if (fin.split(de).length !== 2 || !fin.endsWith(fim)) throw new Error('finance-controller.js mudou de forma');
  const financeiro = fin.slice(0, -fim.length).replace(de, 'async function _financeiro(ctx) {');
  const wrapper = fs.readFileSync(path.join(AQUI, 'finance-resumo-gestao-controller.js'), 'utf8');
  return wrapper + '\n' + financeiro + fim;
}

export function rota() {
  return (
    MARCA +
    '  {\n' +
    '    module: "finance",\n' +
    '    method: "GET",\n' +
    '    path: "/finance/resumo-gestao",\n' +
    '    authMode: "actor",\n' +
    '    webhookSecretName: null,\n' +
    '    requiredPermissions: [],\n' +
    '    source: "portal-horas/finance-resumo-gestao-controller.js",\n' +
    '    handler: compileController(' + JSON.stringify(codigo()) + '),\n' +
    '  },\n'
  );
}

export function montar(texto) {
  const i = texto.indexOf(MARCA);
  if (i >= 0) {
    // A rota 94 termina em "  }," (se houver outra depois) ou "  }" (última).
    const j = texto.indexOf('\n  }', i);
    if (j < 0) throw new Error('fim da rota 94 não achado');
    const virgula = texto[j + 4] === ',';
    const depois = texto.slice(j + 4 + (virgula ? 1 : 0) + 1);
    const nova = virgula ? rota() : rota().replace(/  },\n$/, '  }\n');
    return texto.slice(0, i) + nova + depois;
  }
  const fecho = '  }\n]\n';
  if (!texto.endsWith(fecho)) throw new Error('fim do arquivo mudou de forma');
  return texto.slice(0, -fecho.length) + '  },\n' + rota().replace(/  },\n$/, '  }\n') + ']\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const atual = fs.readFileSync(GERADO, 'utf8');
  const novo = montar(atual);
  if (process.argv.includes('--conferir')) {
    if (novo !== atual) { console.error('routes.generated.ts não bate com a fonte da rota 94'); process.exit(1); }
    console.log('rota 94 confere com a fonte');
  } else {
    fs.writeFileSync(GERADO, novo);
    console.log('gravada a rota 94 em', path.relative(process.cwd(), GERADO));
  }
}
