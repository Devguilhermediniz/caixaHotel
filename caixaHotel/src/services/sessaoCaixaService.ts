import { prisma } from "../db";
import {
  TOLERANCIA_REGISTRO_MINUTOS,
  diffEmMinutos,
  round2,
  toNumber,
  RegraNegocioError,
} from "../utils/helpers";
import { TipoMovimentacao, StatusSessaoCaixa, StatusRegistroMovimentacao } from "@prisma/client";

// =====================================================================
// ABERTURA DE SESSAO
// O caixa passa a ficar "sob responsabilidade" deste turno.
// Exige assinatura do lider do turno + supervisor.
// =====================================================================
export async function abrirSessao(params: {
  turnoDefinicaoId: string;
  data: Date;
  valorContadoAbertura: number;
  liderAberturaId: string;
  supervisorAberturaId: string;
}) {
  const { turnoDefinicaoId, data, valorContadoAbertura, liderAberturaId, supervisorAberturaId } = params;

  // Garante que nao existe outra sessao ATIVA para este turno/data
  const existente = await prisma.sessaoCaixa.findFirst({
    where: { turnoDefinicaoId, data, status: StatusSessaoCaixa.ATIVA },
  });
  if (existente) {
    throw new RegraNegocioError(
      "Ja existe uma sessao ATIVA para este turno nesta data. Encerre-a antes de abrir uma nova."
    );
  }

  const sessao = await prisma.sessaoCaixa.create({
    data: {
      turnoDefinicaoId,
      data,
      valorContadoAbertura,
      liderAberturaId,
      supervisorAberturaId,
      status: StatusSessaoCaixa.ATIVA,
    },
    include: { turnoDefinicao: true, liderAbertura: true, supervisorAbertura: true },
  });

  return sessao;
}

// =====================================================================
// REGISTRO DE PRESENCA
// Marca que um operador esta atuando no caixa durante a sessao.
// Usado depois para estreitar o universo de "candidatos" em caso
// de divergencia nao explicada.
// =====================================================================
export async function registrarEntradaOperador(sessaoCaixaId: string, operadorId: string) {
  await garantirSessaoAtiva(sessaoCaixaId);

  // Evita duplicar presenca em aberto para o mesmo operador
  const presencaAberta = await prisma.presencaOperador.findFirst({
    where: { sessaoCaixaId, operadorId, saida: null },
  });
  if (presencaAberta) return presencaAberta;

  return prisma.presencaOperador.create({
    data: { sessaoCaixaId, operadorId },
  });
}

export async function registrarSaidaOperador(sessaoCaixaId: string, operadorId: string) {
  const presenca = await prisma.presencaOperador.findFirst({
    where: { sessaoCaixaId, operadorId, saida: null },
    orderBy: { entrada: "desc" },
  });
  if (!presenca) {
    throw new RegraNegocioError("Nao ha presenca em aberto para este operador nesta sessao.");
  }
  return prisma.presencaOperador.update({
    where: { id: presenca.id },
    data: { saida: new Date() },
  });
}

// =====================================================================
// REGISTRO DE MOVIMENTACAO (sangria, reposicao, troco, ajuste, venda)
//
// `valor` deve ser SIGNED:
//   - SANGRIA  -> negativo (retira dinheiro do caixa)
//   - REPOSICAO/TROCO recebido/VENDA em dinheiro -> positivo
//   - AJUSTE -> positivo ou negativo, conforme o caso
//
// O sistema compara horarioEvento x horarioRegistro. Se o atraso
// passar de TOLERANCIA_REGISTRO_MINUTOS, marca como ATRASADO e cria
// um ApontamentoIndividual do tipo REGISTRO_ATRASADO.
// =====================================================================
export async function registrarMovimentacao(params: {
  sessaoCaixaId: string;
  tipo: TipoMovimentacao;
  valor: number;
  operadorId: string;
  horarioEvento: Date;
  observacao?: string;
}) {
  const { sessaoCaixaId, tipo, valor, operadorId, horarioEvento, observacao } = params;

  await garantirSessaoAtiva(sessaoCaixaId);

  const horarioRegistro = new Date();
  const atraso = diffEmMinutos(horarioEvento, horarioRegistro);
  const statusRegistro =
    atraso > TOLERANCIA_REGISTRO_MINUTOS
      ? StatusRegistroMovimentacao.ATRASADO
      : StatusRegistroMovimentacao.NA_HORA;

  const movimentacao = await prisma.movimentacaoCaixa.create({
    data: {
      sessaoCaixaId,
      tipo,
      valor,
      operadorId,
      horarioEvento,
      horarioRegistro,
      statusRegistro,
      observacao,
    },
  });

  // Apontamento automatico de atraso de registro (responsabilidade
  // OPERACIONAL individual, nao financeira)
  if (statusRegistro === StatusRegistroMovimentacao.ATRASADO) {
    await prisma.apontamentoIndividual.create({
      data: {
        operadorId,
        sessaoCaixaId,
        movimentacaoId: movimentacao.id,
        tipo: "REGISTRO_ATRASADO",
        descricao: `Movimentacao do tipo ${tipo} (R$ ${round2(valor)}) registrada ${Math.round(
          atraso
        )} min apos o horario do evento (tolerancia: ${TOLERANCIA_REGISTRO_MINUTOS} min).`,
        candidato: false,
      },
    });
  }

  return movimentacao;
}

// =====================================================================
// CALCULO DO VALOR ESPERADO DA SESSAO
// valorEsperado = valorContadoAbertura + soma(valor) de todas as
// movimentacoes registradas durante a sessao.
// =====================================================================
export async function calcularValorEsperado(sessaoCaixaId: string): Promise<number> {
  const sessao = await prisma.sessaoCaixa.findUniqueOrThrow({
    where: { id: sessaoCaixaId },
    include: { movimentacoes: true },
  });

  const somaMovimentacoes = sessao.movimentacoes.reduce(
    (acc, m) => acc + toNumber(m.valor),
    0
  );

  return round2(toNumber(sessao.valorContadoAbertura) + somaMovimentacoes);
}

async function garantirSessaoAtiva(sessaoCaixaId: string) {
  const sessao = await prisma.sessaoCaixa.findUnique({ where: { id: sessaoCaixaId } });
  if (!sessao) throw new RegraNegocioError("Sessao de caixa nao encontrada.");
  if (sessao.status !== StatusSessaoCaixa.ATIVA) {
    throw new RegraNegocioError(
      `Esta sessao nao esta mais ATIVA (status atual: ${sessao.status}). Nao e possivel registrar movimentacoes.`
    );
  }
  return sessao;
}
