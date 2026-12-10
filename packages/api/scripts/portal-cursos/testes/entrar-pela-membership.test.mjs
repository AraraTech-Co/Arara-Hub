// Aprendizado (portal-cursos): quem chega com login entra; a plataforma (canAccessApp)
// já conferiu membership, dono ou admin global antes do handler. Chave sem pessoa: 401.
// Carrega o handler REAL do routes.generated.ts pela marca "// N courses MÉTODO /caminho (".
//   node --test packages/api/scripts/portal-cursos/testes/entrar-pela-membership.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const GEN = process.env.CURSOS_GEN || path.resolve(AQUI, '../../../src/apps/portal-cursos/routes.generated.ts');
const TEXTO = fs.readFileSync(GEN, 'utf8');

const ROTAS = [
  ['DELETE', '/courses/:id'],
  ['DELETE', '/lessons/:id'],
  ['GET', '/courses'],
  ['GET', '/courses/:slug'],
  ['PATCH', '/courses/:id'],
  ['PATCH', '/lessons/:id'],
  ['POST', '/courses'],
  ['POST', '/courses/:id/lessons'],
];

function handler(method, rota) {
  const marca = new RegExp(`// \\d+ courses ${method} ${rota.replace(/[/:]/g, (c) => '\\' + c)} \\(`);
  const m = marca.exec(TEXTO);
  assert.ok(m, `marca da rota ${method} ${rota}`);
  const resto = TEXTO.slice(m.index);
  const lit = /compileController\(("(?:[^"\\]|\\.)*")\)/.exec(resto);
  assert.ok(lit, `literal da rota ${method} ${rota}`);
  const mod = { exports: {} };
  new Function('module', 'exports', JSON.parse(lit[1]))(mod, mod.exports);
  return mod.exports.handler;
}

function modelo() {
  const linhas = [];
  const chamadas = { create: 0, update: 0, delete: 0 };
  return {
    chamadas,
    linhas,
    async findMany() { return linhas.slice(); },
    async findById(id) { return linhas.find((l) => l.id === id) || null; },
    async create(d) { chamadas.create++; const r = { ...d }; linhas.push(r); return r; },
    async update(id, d) { chamadas.update++; const i = linhas.findIndex((l) => l.id === id); if (i >= 0) linhas[i] = { ...linhas[i], ...d }; return linhas[i] || null; },
    async delete(id) { chamadas.delete++; const i = linhas.findIndex((l) => l.id === id); if (i >= 0) linhas.splice(i, 1); return true; },
  };
}

function mundo() {
  const Course = modelo();
  const Lesson = modelo();
  Course.linhas.push({ id: 'c1', slug: 'curso-um', title: 'Curso um', published: true, sort_order: 1 });
  Lesson.linhas.push({ id: 'l1', course_id: 'c1', title: 'Aula um', sort_order: 1 });
  return { models: { Course, Lesson }, gravacoes: () => Course.chamadas.create + Course.chamadas.update + Course.chamadas.delete + Lesson.chamadas.create + Lesson.chamadas.update + Lesson.chamadas.delete };
}

function entrada(method, rota) {
  const params = {};
  if (rota.includes(':id')) params.id = rota.startsWith('/lessons') ? 'l1' : 'c1';
  if (rota.includes(':slug')) params.slug = 'curso-um';
  const body = method === 'POST' || method === 'PATCH' ? { title: 'Título', body: 'Texto' } : undefined;
  return { params, body };
}

async function chamar(w, method, rota, user) {
  const h = handler(method, rota);
  let status = 200;
  let corpo;
  const reply = {
    status(n) { status = n; return reply; },
    send(v) { corpo = v; return { status, corpo: v }; },
    code(n) { status = n; return reply; },
  };
  const { params, body } = entrada(method, rota);
  await h({ method, params, query: {}, body, user, models: w.models, headers: {}, reply });
  return { status, corpo };
}

const MEMBRO = { id: 'usr-membro-01', email: 'membro@exemplo.test', roles: [] };
const USER_GLOBAL = { id: 'usr-membro-02', email: 'user@exemplo.test', roles: ['user'] };

for (const [method, rota] of ROTAS) {
  const nome = `${method} ${rota}`;

  test(`aprendizado ${nome}: login sem papel global de equipe passa`, async () => {
    const w = mundo();
    const r = await chamar(w, method, rota, MEMBRO);
    assert.ok(![401, 403].includes(r.status), `status ${r.status} ${JSON.stringify(r.corpo)}`);
  });

  test(`aprendizado ${nome}: login com papel global "user" passa`, async () => {
    const w = mundo();
    const r = await chamar(w, method, rota, USER_GLOBAL);
    assert.ok(![401, 403].includes(r.status), `status ${r.status}`);
  });

  test(`aprendizado ${nome}: chave de app sem pessoa → 401 e não grava`, async () => {
    const w = mundo();
    const r = await chamar(w, method, rota, { type: 'apiKey', appSlug: 'portal-cursos', scopes: [] });
    assert.equal(r.status, 401);
    assert.equal(w.gravacoes(), 0);
  });

  test(`aprendizado ${nome}: sem ctx.user → 401 e não grava`, async () => {
    const w = mundo();
    const r = await chamar(w, method, rota, null);
    assert.equal(r.status, 401);
    assert.equal(w.gravacoes(), 0);
  });

  test(`aprendizado ${nome}: contraste — papel support continua passando`, async () => {
    const w = mundo();
    const r = await chamar(w, method, rota, { id: 'usr-sup-01', roles: ['support'] });
    assert.ok(![401, 403].includes(r.status), `status ${r.status}`);
  });
}

test('aprendizado: membro sem papel global cria curso de verdade', async () => {
  const w = mundo();
  const r = await chamar(w, 'POST', '/courses', MEMBRO);
  assert.ok(r.status === 200 || r.status === 201, `status ${r.status}`);
  assert.equal(w.models.Course.chamadas.create, 1);
});

test('aprendizado: membro sem papel global lista os cursos', async () => {
  const w = mundo();
  const r = await chamar(w, 'GET', '/courses', MEMBRO);
  assert.equal(r.status, 200);
  assert.equal(r.corpo.count, 1);
});

test('sentinela: 8 rotas', () => {
  assert.equal((TEXTO.match(/\/\/ \d+ courses (GET|POST|PATCH|DELETE) /g) || []).length, ROTAS.length);
});
