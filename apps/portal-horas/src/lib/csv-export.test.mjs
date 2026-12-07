// Testes da célula do CSV: texto que a planilha leria como fórmula sai com
// apóstrofo na frente; número continua número. node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, buildCsv } from './csv-export.js';

test('texto que começa com = + - @ ganha apóstrofo', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+A1*2'), "'+A1*2");
  assert.equal(csvCell('-chamado urgente'), "'-chamado urgente");
  assert.equal(csvCell('@SOMA(A1:A2)'), "'@SOMA(A1:A2)");
});

test('tabulação e retorno no início também ganham apóstrofo', () => {
  assert.equal(csvCell('\t=1+1'), "'\t=1+1");
  // retorno no início: apóstrofo e, por ter quebra de linha, aspas
  assert.equal(csvCell('\r=1+1'), '"\'\r=1+1"');
});

test('fórmula com separador: apóstrofo dentro das aspas', () => {
  assert.equal(csvCell('=HYPERLINK("x";"y")'), '"\'=HYPERLINK(""x"";""y"")"');
});

test('número puro, inclusive negativo, não muda', () => {
  assert.equal(csvCell('-1,50'), '-1,50');
  assert.equal(csvCell('+2'), '+2');
  assert.equal(csvCell(-3.25), '-3.25');
  assert.equal(csvCell('12,00'), '12,00');
  assert.equal(csvCell(0), '0');
});

test('texto comum e vazio não mudam', () => {
  assert.equal(csvCell('Ajuste no chamado 123'), 'Ajuste no chamado 123');
  assert.equal(csvCell('a=b'), 'a=b');
  assert.equal(csvCell(''), '');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell('tem;separador'), '"tem;separador"');
});

test('buildCsv aplica a proteção em cabeçalho e linhas', () => {
  const csv = buildCsv([{ d: '=cmd', h: '-1,50' }], [
    { header: 'Descrição', value: (r) => r.d },
    { header: 'Horas', value: (r) => r.h },
  ]);
  assert.equal(csv, "﻿Descrição;Horas\r\n'=cmd;-1,50\r\n");
});

import { cctFields, CCT_FIELDS, sumFields } from './csv-export.js';

const linhaCct = {
  userId: 'a',
  cct: {
    faixaMinutes: 120, faixaValue: 105,
    excedenteMinutes: 90, excedenteValue: 90,
    fimDeSemanaMinutes: 125, fimDeSemanaValue: 125.01,
    sobreavisoMinutes: 720, sobreavisoValue: 119.88,
    backupMinutes: 0, backupValue: 0,
  },
};

test('cctFields separa 75%, 100% (após 2h, fim de semana/feriado e total), sobreaviso e backup', () => {
  assert.deepEqual(cctFields(linhaCct), {
    he75Min: 120, he75Value: 105,
    he100DiaUtilMin: 90, he100DiaUtilValue: 90,
    he100FdsMin: 125, he100FdsValue: 125.01,
    he100TotalMin: 215, he100TotalValue: 215.01,
    sobreavisoMin: 720, sobreavisoValue: 119.88,
    backupMin: 0, backupValue: 0,
  });
});

test('linha sem CCT (PJ ou mês antes de out/2026) fica com os campos vazios', () => {
  const f = cctFields({ userId: 'p', cct: null });
  assert.deepEqual(Object.keys(f).sort(), [...CCT_FIELDS].sort());
  assert.ok(Object.values(f).every((v) => v === null));
});

test('o total de 100% soma em centavos, sem erro de ponto flutuante', () => {
  const f = cctFields({ cct: { excedenteValue: 0.1, fimDeSemanaValue: 0.2, excedenteMinutes: 1, fimDeSemanaMinutes: 2 } });
  assert.equal(f.he100TotalValue, 0.3);
  assert.equal(f.he100TotalMin, 3);
});

test('a linha de totais soma minutos e valores das pessoas com CCT; as sem CCT contam zero', () => {
  const linhas = [{ ...cctFields(linhaCct) }, { ...cctFields(linhaCct) }, { ...cctFields({}) }];
  const t = sumFields(linhas, CCT_FIELDS);
  assert.equal(t.he75Min, 240);
  assert.equal(t.he100TotalMin, 430);
  assert.equal(t.he100TotalValue, 430.02);
});

import { applySummaryGroups } from './csv-export.js';

test('com um grupo desmarcado, o custo total usa a base paga (PJ pelas horas), não o salário', () => {
  const pj = { monthlyRate: 2400, basePayment: 1692.86, extraAndAttendanceHours: 2, extraAndAttendanceValue: 100, standbyAndBackupHours: 10, standbyAndBackupValue: 50, totalCost: 1842.86 };
  assert.equal(applySummaryGroups(pj, ['normal', 'extraAtt']).totalCost, 1792.86);
  const clt = { monthlyRate: 6000, basePayment: 6000, extraAndAttendanceValue: 10, standbyAndBackupValue: 5 };
  assert.equal(applySummaryGroups(clt, ['normal']).totalCost, 6000);
  // linha antiga sem basePayment: cai no salário
  assert.equal(applySummaryGroups({ monthlyRate: 3000, extraAndAttendanceValue: 1 }, ['extraAtt']).totalCost, 3001);
});
