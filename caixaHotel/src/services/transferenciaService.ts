import { prisma } from "../db";
import { round2, toNumber, RegraNegocioError, TOLERANCIA_DIFERENCA } from "../utils/helpers";
import { StatusSessaoCaixa, StatusTransferencia, StatusOcorrencia } from "@prisma/client";
import { calcularValorEsperado } from "./sessaoCaixaService";
import { gerarApontamentosDeDivergencia } from "./auditoriaService";

// =====================================================================
// ETAPA 1 - ENTREGA (assinatura do Lider do Turno que esta SAINDO)
//
// O turno encerra sua sessao, conta o caixa fisicamente e "entrega"
// para o proximo turno. Neste momento o sistema AINDA NAO aponta
// culpado - apenas registra "aguardando conferencia do proximo turno".
// =====================================================================
export async function encerrarSessaoEEntregar(params: {
  sessaoCaixaId: string;
  valorContadoEntrega: number;
  liderEntregaId: string;
}) {
  const { sessaoCaixaId, valorContadoEntrega, liderEntregaId } = params;

  const sessao = await prisma.sessaoCaixa.findUnique({ where: { id: sessaoCaixaId } });
  if (!sessao) throw new RegraNegocioError("Sessao de caixa nao encontrada.");
  if (sessao.status !== StatusSessaoCaixa.ATIVA) {
    throw new RegraNegocioError("Esta sessao ja foi encerrada anteriormente.");
  }

  const valorEsperado = await calcularValorEsperado(sessaoCaixaId);

  const [sessaoAtualizada, transferencia] = await prisma.$transaction([
    prisma.sessaoCaixa.update({
      where: { id: sessaoCaixaId },
      data: {
        status: StatusSessaoCaixa.AGUARDANDO_CONFERENCIA,
        valorContadoEncerramento: valorContadoEntrega,
        liderEncerramentoId: liderEntregaId,
        encerradaEm: new Date(),
      },
    }),
    prisma.transferenciaCaixa.create({
      data: {
        sessaoOrigemId: sessaoCaixaId,
        valorEsperado,
        valorContadoEntrega,
        liderEntregaId,
        status: StatusTransferencia.AGUARDANDO_CONFERENCIA,
      },
    }),
  ]);

  return { sessao: sessaoAtualizada, transferencia };
}

// =====================================================================
// ETAPA 2 - CONFERENCIA (assinatura do Lider do Turno que esta ENTRANDO)
//
// O proximo turno conta o caixa novamente. O sistema calcula a
// diferenca = valorContadoRecebimento - valorEsperado.
//
// Regra de ouro: nenhuma diferenca fica "perdida". Se diferenca != 0,
// o sistema OBRIGA o registro de uma Ocorrencia, atribuida ao turno
// ANTERIOR (sessaoOrigem) - o proximo turno nao herda a divergencia.
// =====================================================================
export async function conferirRecebimento(params: {
  transferenciaId: string;
  valorContadoRecebimento: number;
  liderRecebimentoId: string;
}) {
  const { transferenciaId, valorContadoRecebimento, liderRecebimentoId } = params;

  const transferencia = await prisma.transferenciaCaixa.findUnique({
    where: { id: transferenciaId },
    include: { sessaoOrigem: true },
  });
  if (!transferencia) throw new RegraNegocioError("Transferencia nao encontrada.");
  if (transferencia.status !== StatusTransferencia.AGUARDANDO_CONFERENCIA) {
    throw new RegraNegocioError(
      `Esta transferencia nao esta aguardando conferencia (status atual: ${transferencia.status}).`
    );
  }

  const diferenca = round2(valorContadoRecebimento - toNumber(transferencia.valorEsperado));
  const temDiferenca = Math.abs(diferenca) > TOLERANCIA_DIFERENCA;

  const resultado = await prisma.$transaction(async (tx) => {
    const transferenciaAtualizada = await tx.transferenciaCaixa.update({
      where: { id: transferenciaId },
      data: {
        valorContadoRecebimento,
        diferenca,
        liderRecebimentoId,
        recebidoEm: new Date(),
        status: StatusTransferencia.AGUARDANDO_VALIDACAO,
      },
    });

    let ocorrencia = null;
    if (temDiferenca) {
      // A diferenca eh atribuida ao turno ANTERIOR (sessaoOrigem),
      // pois foi ele quem detinha a posse do caixa.
      ocorrencia = await tx.ocorrencia.create({
        data: {
          transferenciaId,
          diferenca,
          turnoResponsavelId: transferencia.sessaoOrigemId,
          status: StatusOcorrencia.PENDENTE_DE_JUSTIFICATIVA,
        },
      });
    }

    return { transferenciaAtualizada, ocorrencia };
  });

  // Gera apontamentos individuais (candidatos a "nao registraram
  // corretamente") com base em quem estava presente na sessao de origem
  if (resultado.ocorrencia) {
    await gerarApontamentosDeDivergencia({
      sessaoCaixaId: transferencia.sessaoOrigemId,
      ocorrenciaId: resultado.ocorrencia.id,
      diferenca,
    });
  }

  return resultado;
}

// =====================================================================
// ETAPA 3 - VALIDACAO (assinatura do Supervisor)
//
// Fecha a "cadeia de custodia": cria a SessaoCaixa de DESTINO (a nova
// posse do caixa, ja sob responsabilidade do proximo turno) e, se
// houver ocorrencia pendente, registra a decisao do supervisor sobre
// como tratar a diferenca:
//   - NOVO_SALDO_BASE: o proximo turno assume o valor efetivamente
//     contado (a perda fica "absorvida" no novo saldo de abertura)
//   - REPOSICAO_SUPERVISOR: o supervisor repoe a diferenca, e o
//     proximo turno abre exatamente no valor esperado
// =====================================================================
export async function validarTransferencia(params: {
  transferenciaId: string;
  supervisorId: string;
  // proximo turno que vai assumir a posse do caixa
  proximoTurnoDefinicaoId: string;
  proximaData: Date;
  // obrigatorio apenas se houver ocorrencia pendente
  decisaoOcorrencia?: "NOVO_SALDO_BASE" | "REPOSICAO_SUPERVISOR";
  justificativa?: string;
}) {
  const {
    transferenciaId,
    supervisorId,
    proximoTurnoDefinicaoId,
    proximaData,
    decisaoOcorrencia,
    justificativa,
  } = params;

  const transferencia = await prisma.transferenciaCaixa.findUnique({
    where: { id: transferenciaId },
    include: { ocorrencia: true },
  });
  if (!transferencia) throw new RegraNegocioError("Transferencia nao encontrada.");
  if (transferencia.status !== StatusTransferencia.AGUARDANDO_VALIDACAO) {
    throw new RegraNegocioError(
      `Esta transferencia nao esta aguardando validacao do supervisor (status atual: ${transferencia.status}).`
    );
  }
  if (transferencia.ocorrencia && !decisaoOcorrencia) {
    throw new RegraNegocioError(
      "Existe uma ocorrencia pendente. Informe a decisao: NOVO_SALDO_BASE ou REPOSICAO_SUPERVISOR."
    );
  }

  // Define o saldo de abertura do proximo turno
  let valorAberturaProximaSessao = toNumber(transferencia.valorContadoRecebimento!);
  if (transferencia.ocorrencia && decisaoOcorrencia === "REPOSICAO_SUPERVISOR") {
    // Supervisor cobre a diferenca: proximo turno abre no valor esperado original
    valorAberturaProximaSessao = toNumber(transferencia.valorEsperado);
  }
  // Se NOVO_SALDO_BASE (ou sem ocorrencia), abre exatamente com o valor contado no recebimento

  return prisma.$transaction(async (tx) => {
    const novaSessao = await tx.sessaoCaixa.create({
      data: {
        turnoDefinicaoId: proximoTurnoDefinicaoId,
        data: proximaData,
        valorContadoAbertura: round2(valorAberturaProximaSessao),
        liderAberturaId: transferencia.liderRecebimentoId!,
        supervisorAberturaId: supervisorId,
        status: StatusSessaoCaixa.ATIVA,
      },
    });

    const transferenciaAtualizada = await tx.transferenciaCaixa.update({
      where: { id: transferenciaId },
      data: {
        supervisorId,
        validadoEm: new Date(),
        status: StatusTransferencia.CONCLUIDA,
        sessaoDestinoId: novaSessao.id,
      },
    });

    // Encerra de fato a sessao de origem (arquivada)
    await tx.sessaoCaixa.update({
      where: { id: transferencia.sessaoOrigemId },
      data: { status: StatusSessaoCaixa.ENCERRADA },
    });

    let ocorrenciaAtualizada = null;
    if (transferencia.ocorrencia) {
      ocorrenciaAtualizada = await tx.ocorrencia.update({
        where: { id: transferencia.ocorrencia.id },
        data: {
          status:
            decisaoOcorrencia === "REPOSICAO_SUPERVISOR"
              ? StatusOcorrencia.APROVADA_REPOSICAO_SUPERVISOR
              : StatusOcorrencia.APROVADA_NOVO_SALDO_BASE,
          decisao: decisaoOcorrencia,
          justificativa,
          supervisorAprovacaoId: supervisorId,
          resolvidoEm: new Date(),
        },
      });
    }

    return { novaSessao, transferencia: transferenciaAtualizada, ocorrencia: ocorrenciaAtualizada };
  });
}
