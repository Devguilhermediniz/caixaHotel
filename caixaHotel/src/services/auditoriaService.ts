import { prisma } from "../db";
import { round2 } from "../utils/helpers";

// =====================================================================
// Quando uma Ocorrencia eh criada (diferenca != 0 na conferencia),
// o valorEsperado da transferencia JA leva em conta todas as
// movimentacoes registradas. Logo, qualquer diferenca remanescente
// e, por definicao, algo que NAO foi registrado corretamente
// (ou foi registrado com valor errado).
//
// O sistema nao "acusa" diretamente: ele gera um ApontamentoIndividual
// do tipo MOVIMENTACAO_NAO_REGISTRADA, marcado como `candidato`, para
// cada operador que esteve PRESENTE no caixa durante a sessao de
// origem. Isso estreita o universo de suspeitos sem afirmar culpa.
// =====================================================================
export async function gerarApontamentosDeDivergencia(params: {
  sessaoCaixaId: string;
  ocorrenciaId: string;
  diferenca: number;
}) {
  const { sessaoCaixaId, ocorrenciaId, diferenca } = params;

  const presencas = await prisma.presencaOperador.findMany({
    where: { sessaoCaixaId },
    include: { operador: true },
  });

  // Se ninguem registrou presenca explicita, cai de volta para os
  // operadores que lancaram QUALQUER movimentacao nesta sessao
  let candidatos = presencas.map((p) => p.operadorId);
  if (candidatos.length === 0) {
    const movimentacoes = await prisma.movimentacaoCaixa.findMany({
      where: { sessaoCaixaId },
      select: { operadorId: true },
      distinct: ["operadorId"],
    });
    candidatos = movimentacoes.map((m) => m.operadorId);
  }

  // Remove duplicados
  candidatos = Array.from(new Set(candidatos));

  if (candidatos.length === 0) return [];

  const descricao = `Ocorrencia #${ocorrenciaId.slice(0, 8)}: diferenca de R$ ${round2(
    diferenca
  )} encontrada na conferencia, sem movimentacao registrada que a explique. ` +
    `Este operador estava presente no caixa durante o turno e e um candidato a investigacao ` +
    `(nao representa culpa confirmada).`;

  const apontamentos = await prisma.$transaction(
    candidatos.map((operadorId) =>
      prisma.apontamentoIndividual.create({
        data: {
          operadorId,
          sessaoCaixaId,
          tipo: "MOVIMENTACAO_NAO_REGISTRADA",
          descricao,
          candidato: true,
        },
      })
    )
  );

  return apontamentos;
}

// =====================================================================
// Score de "qualidade de registro" por operador.
// Independente de quem paga a diferenca financeira do turno - serve
// para a controladoria identificar padroes individuais ao longo do
// tempo (ex: o mesmo operador aparece repetidamente como candidato
// em sessoes com divergencia).
// =====================================================================
export async function calcularScoreOperador(operadorId: string) {
  const totalMovimentacoes = await prisma.movimentacaoCaixa.count({
    where: { operadorId },
  });

  const registrosAtrasados = await prisma.apontamentoIndividual.count({
    where: { operadorId, tipo: "REGISTRO_ATRASADO" },
  });

  const candidaturasNaoRegistrado = await prisma.apontamentoIndividual.count({
    where: { operadorId, tipo: "MOVIMENTACAO_NAO_REGISTRADA" },
  });

  // Base do score = total de movimentacoes registradas + estimativa de
  // movimentacoes nao registradas (cada candidatura conta como uma
  // possivel ocorrencia nao lancada)
  const base = totalMovimentacoes + candidaturasNaoRegistrado;
  const eventosComProblema = registrosAtrasados + candidaturasNaoRegistrado;

  const score = base === 0 ? 100 : round2(((base - eventosComProblema) / base) * 100);

  return {
    operadorId,
    totalMovimentacoes,
    registrosAtrasados,
    candidaturasNaoRegistrado,
    score,
  };
}

/** Score de todos os operadores ativos, ordenado do pior para o melhor. */
export async function rankingScoreOperadores() {
  const operadores = await prisma.usuario.findMany({
    where: { ativo: true, papel: { in: ["OPERADOR", "LIDER"] } },
  });

  const scores = await Promise.all(operadores.map((op) => calcularScoreOperador(op.id)));

  return scores
    .map((s, i) => ({ nome: operadores[i].nome, ...s }))
    .sort((a, b) => a.score - b.score);
}

// =====================================================================
// Detalhe de uma ocorrencia, no formato pensado para o dashboard
// da controladoria (data, turnos envolvidos, diferenca, assinaturas
// e candidatos a auditoria individual).
// =====================================================================
export async function detalheOcorrencia(ocorrenciaId: string) {
  const ocorrencia = await prisma.ocorrencia.findUniqueOrThrow({
    where: { id: ocorrenciaId },
    include: {
      turnoResponsavel: { include: { turnoDefinicao: true, liderEncerramento: true } },
      supervisorAprovacao: true,
      transferencia: {
        include: {
          liderEntrega: true,
          liderRecebimento: true,
          supervisor: true,
          sessaoDestino: { include: { turnoDefinicao: true } },
        },
      },
    },
  });

  const candidatos = await prisma.apontamentoIndividual.findMany({
    where: { sessaoCaixaId: ocorrencia.turnoResponsavelId, tipo: "MOVIMENTACAO_NAO_REGISTRADA" },
    include: { operador: true },
  });

  return {
    id: ocorrencia.id,
    diferenca: ocorrencia.diferenca,
    status: ocorrencia.status,
    decisao: ocorrencia.decisao,
    justificativa: ocorrencia.justificativa,
    turnoResponsavel: ocorrencia.turnoResponsavel.turnoDefinicao.nome,
    entreguePor: ocorrencia.turnoResponsavel.liderEncerramento?.nome ?? null,
    recebidoPor: ocorrencia.transferencia.liderRecebimento?.nome ?? null,
    supervisor: ocorrencia.supervisorAprovacao?.nome ?? null,
    proximoTurno: ocorrencia.transferencia.sessaoDestino?.turnoDefinicao.nome ?? null,
    candidatosAuditoria: candidatos.map((c) => ({
      operador: c.operador.nome,
      descricao: c.descricao,
    })),
  };
}

// =====================================================================
// Linha do dashboard geral da controladoria: data, turno que entregou,
// turno que recebeu e diferenca encontrada.
// =====================================================================
export async function dashboardControladoria() {
  const transferencias = await prisma.transferenciaCaixa.findMany({
    where: { status: "CONCLUIDA" },
    include: {
      sessaoOrigem: { include: { turnoDefinicao: true } },
      sessaoDestino: { include: { turnoDefinicao: true } },
      ocorrencia: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return transferencias.map((t) => ({
    transferenciaId: t.id,
    data: t.sessaoOrigem.data,
    turnoEntregou: t.sessaoOrigem.turnoDefinicao.nome,
    turnoRecebeu: t.sessaoDestino?.turnoDefinicao.nome ?? null,
    diferenca: t.diferenca ?? 0,
    ocorrenciaId: t.ocorrencia?.id ?? null,
  }));
}
